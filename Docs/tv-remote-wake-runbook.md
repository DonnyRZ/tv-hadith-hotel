# Group check-in and room TV wake

## Hotel desk topology

The receptionist opens the same production Staff Web URL from a workstation on
the hotel's staff network. The browser uses the normal HTTPS Staff Web, API,
and realtime endpoints; it does not contact a TV or gateway directly.

```text
Reception desk browser --HTTPS--> Staff Web/API on VPS <--> shared PostgreSQL
                                        ^
                                        | outbound HTTPS long-poll
Hotel wake gateway on TV VLAN ----------+
        |
        +-- local UDP broadcast --> paired room TVs
```

The hotel's always-on gateway initiates the connection to the API. No inbound
port, public port forward, browser CORS exception, or VPN client on the
reception workstation is needed. The API and gateway share one random bearer
token over HTTPS. The gateway sends only room and device identifiers to the
API and never receives guest names.

The hotel needs working outbound HTTPS from the staff workstation and gateway
host to the production Staff Web/API domain. The gateway host also needs a
network interface and route to the TV VLAN's broadcast address. Place the
gateway on the TV VLAN (or provide a tested routed interface); do not assume
the reception Wi-Fi can reach isolated TV devices. If TVs use isolated VLANs,
verify routing for each segment before enabling the feature. The existing
production Staff Web, API, and PostgreSQL remain the single shared application
topology; this does not create a second local API or database.

The flow works from the hotel because the gateway makes an outbound HTTPS
connection and sends Wake-on-LAN packets locally. It does not require the VPS
to open a connection into the hotel. It still depends on hotel internet for
the Staff Web/API, and it does not provide offline check-in if the hotel loses
internet access.

## Staff flow and status

The receptionist can add up to 30 guests, choose a different vacant room for
each person, enter a stay length, then confirm the group once. Successful
assignments publish the existing room update event so a connected EGI TV app
refreshes the current guest welcome. Wake requests are sent after assignment;
a wake failure does not undo check-in.

Staff see assignment and wake results separately. “Wake signal sent” means the
gateway sent a Wake-on-LAN packet. It is not proof that the TV powered on or
opened EGI TV. If the gateway agent is disconnected, the result is
`GATEWAY_UNAVAILABLE`; an unset API token reports `GATEWAY_NOT_CONFIGURED`.

## Hotel gateway setup

Run one gateway agent on an always-on Linux host in the hotel that can reach
the TV VLAN and the internet. The agent uses Node.js 24 and only Node built-ins.
It long-polls the production API over HTTPS for commands, then broadcasts each
Wake-on-LAN packet on the local TV network. The gateway does not listen on a
network port.

Configure the same random secret, at least 32 characters long, in both places:

- API runtime file on the VPS: `TV_WAKE_GATEWAY_TOKEN` in
  `/var/www/egi-tv/shared/api.env`.
- Gateway host file: `TV_WAKE_GATEWAY_TOKEN` in
  `/etc/egi-tv-wake-gateway.env`.

Keep both files owner-readable only (`0600`); do not commit the token or place
it in GitHub variables. The API fails production startup if a configured
gateway token is shorter than 32 characters.

Generate a token on a trusted admin machine with `openssl rand -hex 32`. To
rotate it, update the API and gateway files in the same maintenance window,
then restart the API and gateway service; requests fail authentication until
both sides use the same value.

Set these values in `/etc/egi-tv-wake-gateway.env` on the hotel host:

```text
TV_WAKE_API_URL=https://<production-staff-host>/api/v1
TV_WAKE_GATEWAY_TOKEN=<same-random-secret-as-the-API>
TV_WAKE_ROOM_MACS='{"201":{"macAddress":"AA:BB:CC:DD:EE:FF","broadcastAddress":"192.168.20.255"}}'
TV_WAKE_UDP_PORT=9
```

`TV_WAKE_ROOM_MACS` is stored only on the hotel gateway, keyed by room number.
Use each TV's actual network-interface MAC and its TV VLAN broadcast address.
The production Staff Web hostname works as the API hostname because the
reverse proxy forwards `/api/*` to the API. The agent requires outbound TCP
443 to that hostname and UDP 9 (or the tested model's configured port) to the
local TV VLAN. No inbound firewall rule is required.

Install and run the service from a checkout on the hotel host:

```sh
sudo install -d -m 0755 /opt/egi-tv
sudo install -m 0644 tools/tv-wake-gateway.mjs /opt/egi-tv/tv-wake-gateway.mjs
sudo install -m 0600 /dev/null /etc/egi-tv-wake-gateway.env
sudoedit /etc/egi-tv-wake-gateway.env
sudo install -m 0644 infrastructure/deploy/egi-tv-wake-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now egi-tv-wake-gateway
sudo systemctl status egi-tv-wake-gateway
```

Use `journalctl -u egi-tv-wake-gateway` to review connection errors. The
service runs as a dynamic unprivileged system user and restarts automatically.
After the API token is configured and the agent is connected, a staff wake
request should complete within the API's 12-second timeout.

The current VPS Compose deployment runs one API instance, and its short-lived
wake relay queue is held in API memory. Keep it as a single API instance. If an
API restart interrupts an active wake request, Staff Web reports the gateway
unavailable and staff can retry. Before scaling the API horizontally or
requiring durable wake retries, move this relay to shared durable storage such
as the existing PostgreSQL or Redis service.

## Hardware acceptance gate

Before enabling wake for guests, test one representative TV from every model
and network segment:

1. From the reception workstation on the actual staff network, open the
   production Staff Web URL and sign in. Confirm its `/api/v1` and realtime
   connections succeed through the normal HTTPS origin.
2. Confirm the gateway service is active and its logs show successful API
   polling. Do not expose the gateway to the public internet.
3. Record manufacturer, exact model, Android TV/Google TV build, firmware,
   network type, VLAN, and room MAC address.
4. Put the TV in its normal standby state with the room app closed. Send one
   gateway wake request and observe the TV physically. `PACKET_SENT` alone does
   not pass this step.
5. Confirm EGI TV opens as the Home app after standby wake and displays the
   guest assigned to that room. Confirm the same behavior after a normal
   restart and after checking out and assigning a different guest.
6. Repeat for wired and Wi-Fi TVs and for every isolated TV network segment.

Wake-on-LAN may fail if the TV fully powers off its network adapter, disables
network standby, or uses a model/segment that does not support the packet. If a
model fails the wake or Home-app check, disable wake for that room/model and
use the manual power-on fallback until a tested alternative is selected. This
implementation does not include vendor IP Control, an IR blaster, or HDMI-CEC
control.
