// Current DeepSeek Chat Completions model IDs; legacy IDs are migrated at the boundary.
export const MODEL_CHOICES = [
  { id: 'deepseek-flash', name: 'DeepSeek Flash', description: 'งานทั่วไปและเขียนโค้ด' },
  { id: 'deepseek-v4-pro', name: 'DeepSeek Pro', description: 'งานที่ต้องการความสามารถสูง' },
];
export const EFFORT_CHOICES = ['none', 'low', 'high', 'max'];
export function modelSelection(model, effort) {
  const legacy = { 'deepseek-chat': 'deepseek-flash', 'deepseek-reasoner': 'deepseek-flash', 'deepseek-v4-flash': 'deepseek-flash' };
  const requested = model || process.env.DEEPSEEK_MODEL || 'deepseek-flash';
  const id = legacy[requested] || requested;
  const reasoningEffort = effort ?? (requested === 'deepseek-reasoner' ? 'high' : 'none');
  if (!MODEL_CHOICES.some(m => m.id === id) || !EFFORT_CHOICES.includes(reasoningEffort)) throw Object.assign(new Error('โมเดลหรือระดับการคิดไม่ถูกต้อง'), { status: 400 });
  return { model: id, reasoningEffort };
}
export function modelPayload(selection) {
  return { model: selection.model, thinking: { type: selection.reasoningEffort === 'none' ? 'disabled' : 'enabled' }, reasoning_effort: selection.reasoningEffort };
}
