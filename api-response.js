// Never expose a proxy's HTML page as a JSON parser exception to the user.
export async function readApiJson(response,source='เซิร์ฟเวอร์'){
 const text=await response.text();try{const value=JSON.parse(text);if(value&&typeof value==='object')return value;}catch{}
 const status=response.status,reason={413:'ข้อมูลคำขอใหญ่เกินไป',429:'ระบบกำลังทำงานเต็ม',502:'การเชื่อมต่อกับระบบ AI ขาดระหว่างทำงาน',503:'ระบบกำลังอัปเดตหรือยังไม่พร้อม',504:'รอคำตอบจากระบบนานเกินไป'}[status]||'ได้รับคำตอบที่ไม่ใช่ JSON';
 throw Object.assign(Error(source+': '+reason+' (HTTP '+status+') · งานที่เขียนสำเร็จแล้วยังอยู่ ให้ทำต่อจากจุดเดิม'),{status,code:'INVALID_API_RESPONSE'});
}
