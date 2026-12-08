import { describe, expect, it } from 'vitest';

import { TvPresenceRegistry } from './tv-presence.registry';

describe('TV online presence', () => {
  it('keeps a device online until its last realtime socket disconnects', () => {
    const presence = new TvPresenceRegistry();
    presence.connect('tv-1', 'socket-1');
    presence.connect('tv-1', 'socket-2');

    expect(presence.isOnline('tv-1')).toBe(true);
    presence.disconnect('socket-1');
    expect(presence.isOnline('tv-1')).toBe(true);
    presence.disconnect('socket-2');
    expect(presence.isOnline('tv-1')).toBe(false);
  });
});
