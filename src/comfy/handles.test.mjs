import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadNameOf, viewUrlOf, handleFromComfy, takeDirs } from './handles.mjs';

test('uploadNameOf drops the input root and keeps the name as is', () => {
  assert.equal(uploadNameOf('input/simplijutsu/uploads/a b.mp4'), 'simplijutsu/uploads/a b.mp4');
  assert.equal(uploadNameOf('input/simplijutsu/uploads/é#1.mp4'), 'simplijutsu/uploads/é#1.mp4');
});

test('uploadNameOf refuses an output handle and anything that is not a handle', () => {
  assert.throws(() => uploadNameOf('output/simplijutsu/t/a.mp4'));
  assert.throws(() => uploadNameOf('simplijutsu/uploads/a.mp4'));
  assert.throws(() => uploadNameOf(undefined));
});

test('viewUrlOf encodes a space, unicode and a hash in each part', () => {
  assert.equal(
    viewUrlOf('input/simplijutsu/uploads/a b#é.mp4'),
    '/view?filename=a%20b%23%C3%A9.mp4&subfolder=simplijutsu%2Fuploads&type=input',
  );
  assert.equal(
    viewUrlOf('output/simplijutsu/take-1/scene_0_00001_.mp4'),
    '/view?filename=scene_0_00001_.mp4&subfolder=simplijutsu%2Ftake-1&type=output',
  );
});

test('viewUrlOf refuses something that is not a handle', () => {
  assert.throws(() => viewUrlOf('temp/x.mp4'));
});

test('handleFromComfy joins type, subfolder and filename', () => {
  assert.equal(
    handleFromComfy({ filename: 'scene_0_00001_.mp4', subfolder: 'simplijutsu/take-1', type: 'output' }),
    'output/simplijutsu/take-1/scene_0_00001_.mp4',
  );
  assert.equal(handleFromComfy({ filename: 'a.png', subfolder: '', type: 'input' }), 'input/a.png');
  assert.throws(() => handleFromComfy({ filename: 'a.png', subfolder: '', type: 'temp' }));
});

test('handleFromComfy turns the backslashes of a Windows subfolder into forward slashes', () => {
  // ComfyUI on Windows answers /history with the subfolder os.path.normpath made.
  assert.equal(
    handleFromComfy({ filename: 'cut_00001_.png', subfolder: 'simplijutsu\\cutouts', type: 'output' }),
    'output/simplijutsu/cutouts/cut_00001_.png',
  );
  assert.equal(
    handleFromComfy({ filename: 'scene_1_00001_.mp4', subfolder: 'simplijutsu\\take-1', type: 'output' }),
    'output/simplijutsu/take-1/scene_1_00001_.mp4',
  );
});

test('a handle survives the round trip through viewUrlOf and handleFromComfy', () => {
  const handle = 'input/simplijutsu/uploads/a b#é.mp4';
  const q = new URL(viewUrlOf(handle), 'http://x').searchParams;
  assert.equal(handleFromComfy({ filename: q.get('filename'), subfolder: q.get('subfolder'), type: q.get('type') }), handle);
});

test('takeDirs names the working and the result folder', () => {
  assert.deepEqual(takeDirs('take-1'), {
    work: 'input/simplijutsu/runs/take-1', out: 'output/simplijutsu/take-1',
  });
});
