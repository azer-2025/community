import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Recorder } from './recorder.ts';

function microphone(t, getUserMedia, createRecorder) {
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } });
  const savedRecorder = globalThis.MediaRecorder;
  const savedWindow = globalThis.window;
  globalThis.MediaRecorder = createRecorder;
  globalThis.window = { setTimeout, clearTimeout };
  t.after(() => {
    if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator);
    else delete globalThis.navigator;
    globalThis.MediaRecorder = savedRecorder;
    globalThis.window = savedWindow;
  });
}

test('permission resolving after release never creates a recording', async (t) => {
  let grant;
  let closed = 0;
  microphone(
    t,
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
    class {
      constructor() {
        assert.fail('late permission must not activate MediaRecorder');
      }
    },
  );
  const recorder = new Recorder();
  const pending = recorder.start(30, () => assert.fail('there is no auto-stop timer'));
  recorder.cancel();
  grant({ getTracks: () => [{ stop: () => closed++ }] });
  assert.equal(await pending, false);
  assert.equal(closed, 1);
  assert.equal(recorder.startedAt, 0);
});

test('failed MediaRecorder initialization closes the granted input stream', async (t) => {
  let closed = 0;
  microphone(
    t,
    async () => ({ getTracks: () => [{ stop: () => closed++ }] }),
    class {
      constructor() {
        throw new Error('unsupported recorder format');
      }
    },
  );
  const recorder = new Recorder();
  await assert.rejects(
    recorder.start(30, () => {}),
    /没能开始录音/,
  );
  assert.equal(closed, 1);
  assert.equal(recorder.startedAt, 0);
});
