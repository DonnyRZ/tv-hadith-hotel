# Group check-in and room TV wake

## Designed staff flow

The ImageGen UI mockup is saved at
[`design/egi-tv-bulk-checkin-mockup.png`](design/egi-tv-bulk-checkin-mockup.png).
The receptionist can add up to 30 guests, choose a different vacant room for
each person, enter a stay length, then confirm the group once. The API records
each room independently and reports conflicts row by row. Successful
assignments publish the existing room update event so a connected EGI TV app
refreshes the current guest welcome.

The wake request runs after check-in. A wake failure does not undo an
assignment. Staff see check-in status and wake status separately. “Wake signal
sent” means the gateway sent a Wake-on-LAN packet; it is not proof that the TV
powered on or opened EGI TV.

## Current wake method

The first hardware hypothesis is Wake-on-LAN over the hotel's local network.
The API sends a private authenticated request to one hotel gateway, and the
gateway sends UDP magic packets to the configured room MAC addresses. It does
not send guest names or guest data to the gateway. The TV MAC map stays on that
gateway and is keyed by room number.

Wake-on-LAN may fail when a TV is fully powered off, has disabled network
standby, is on a Wi-Fi adapter that powers down, uses a different VLAN, or
does not implement Wake-on-LAN. It is only an initial hypothesis; there is no
hotel TV hardware test result yet. A packet send result must never be described
as a confirmed power-on.

## Gateway setup

The gateway requires Node.js 24 and uses only Node built-ins. Run it on one
small always-on host that can reach the TV network. Keep it bound to loopback
when colocated with an API tunnel, or bind only to a private hotel/VPN
interface. Do not publish its port to the public internet. When the API runs
outside the hotel, establish private routing or a VPN first; the API cannot
send a local broadcast packet across the internet by itself.

Configure these environment values on the gateway host:

- `TV_WAKE_GATEWAY_TOKEN`: a random secret of at least 32 characters, also set
  on the API server.
- `TV_WAKE_ROOM_MACS`: JSON keyed by room number, for example
  `{"201":{"macAddress":"AA:BB:CC:DD:EE:FF","broadcastAddress":"192.168.20.255"}}`.
- `TV_WAKE_GATEWAY_BIND_ADDRESS`: defaults to `127.0.0.1`; use only a private
  hotel or VPN address if the API reaches the gateway over that interface.
- `TV_WAKE_GATEWAY_PORT`: defaults to `4319`.
- `TV_WAKE_UDP_PORT`: defaults to `9`; set to `7` only if required by the
  tested TV model/network.

Run `node tools/tv-wake-gateway.mjs`. Configure the API with
`TV_WAKE_GATEWAY_URL` pointing to `http://<private-gateway>:4319/v1/tv/wake`
or an HTTPS endpoint on the private network, and set the same
`TV_WAKE_GATEWAY_TOKEN`. If these are absent, the staff UI reports that the
gateway is not configured and check-in still completes.

## Hardware acceptance gate

Before enabling wake for guests, test one representative TV from every model
and network segment:

1. Record manufacturer, exact model, Android TV/Google TV build, firmware,
   network type, VLAN, and room MAC address.
2. Put the TV in its normal standby state with the room app closed. Confirm
   whether its network interface remains reachable while in standby.
3. Send one gateway wake request and observe the TV physically. Record if it
   wakes; a `PACKET_SENT` gateway response alone does not pass this step.
4. Confirm EGI TV opens as the Home app after standby wake and displays the
   guest assigned to that room. Confirm the same behavior after a normal TV
   restart.
5. Repeat after checking out and checking in a different guest to ensure the
   next guest's welcome appears, not the previous one.
6. Verify each configured room MAC and broadcast address. Test Wi-Fi and wired
   TVs separately if both are used.

If a model fails the wake or Home-app check, disable wake for that room/model
and use the existing manual power-on fallback until a tested alternative is
selected. This implementation does not include vendor IP Control, an IR
blaster, or HDMI-CEC control.
