const sendPush = require('../src/utils/sendPush');

beforeEach(() => { global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ data: [] }) }); });

test('sends to both Expo token formats, skips junk, urgent channel + badge', async () => {
  await sendPush(['ExponentPushToken[a]', 'ExpoPushToken[b]', 'junk', null], 'T', 'B', { x: 1 }, { urgent: true, badge: 2 });
  const msgs = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(msgs.map(m => m.to)).toEqual(['ExponentPushToken[a]', 'ExpoPushToken[b]']);
  expect(msgs[0]).toMatchObject({ channelId: 'urgent', badge: 2, priority: 'high', data: { x: 1 } });
});

test('no valid token → no request', async () => {
  await sendPush('nope', 'T', 'B');
  expect(global.fetch).not.toHaveBeenCalled();
});
