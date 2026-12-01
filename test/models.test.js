import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelSelection, modelPayload } from '../services/models.js';
test('legacy DeepSeek names migrate; unsupported models and effort are rejected',()=>{
  assert.deepEqual(modelSelection('deepseek-chat'),{model:'deepseek-flash',reasoningEffort:'none'});
  assert.deepEqual(modelSelection('deepseek-reasoner'),{model:'deepseek-flash',reasoningEffort:'high'});
  assert.equal(modelPayload(modelSelection('deepseek-flash','none')).thinking.type,'disabled');
  assert.equal(modelPayload(modelSelection('deepseek-v4-pro','max')).reasoning_effort,'max');
  assert.throws(()=>modelSelection('unknown'),/ไม่ถูกต้อง/);
  assert.throws(()=>modelSelection('deepseek-flash','ultra'),/ไม่ถูกต้อง/);
});
