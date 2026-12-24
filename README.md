# DUCK CITY CCTV CONTROL ROOM

เว็บ CCTV หลายช่องสำหรับ Roblox พร้อมมุมมอง 3D แบบ Roblox, ดูสด, เลือกผู้เล่น, และเล่นข้อมูลย้อนหลังรายวัน

## 1) Deploy บน Render

1. สร้าง GitHub repository ใหม่ หรือแทนที่ไฟล์ใน repository เดิมด้วยไฟล์ทั้งหมดในโฟลเดอร์นี้
2. ต้องวาง `server.js`, `package.json`, `public/index.html` ไว้ที่ root ตามโครงสร้างนี้ (อย่าวางซ้อนโฟลเดอร์อีกชั้น)
3. Render: New Web Service → เชื่อม GitHub → Runtime Node → Build Command `npm install` → Start Command `npm start`
4. ตั้ง Environment Variables:
   - `ADMIN_TOKEN` = รหัสผ่านยาวแบบสุ่มสำหรับเข้าเว็บ
   - `ROBLOX_API_SECRET` = Secret อีกชุดสำหรับให้ Roblox ส่งข้อมูล
   - `DATABASE_URL` = Neon PostgreSQL connection string (แนะนำให้ใช้ เพื่อให้คลิปอยู่ต่อหลัง Render restart)
   - `PORT` ไม่จำเป็นต้องตั้งเอง
5. Deploy แล้วเปิด `https://YOUR-SERVICE.onrender.com/api/health` ต้องเห็น `ok:true` และ `database:"connected"`

## 2) Roblox Studio

1. เปิด Game Settings → Security → เปิด Allow HTTP Requests
2. นำ `roblox/ServerScriptService/CCTVRecorder.server.lua` ไปใส่ใน `ServerScriptService`
3. แก้ `API_BASE` เป็น URL Render จริง (ไม่ต้องมี `/` ปิดท้าย)
4. แก้ `API_SECRET` ให้ตรงกับ `ROBLOX_API_SECRET` ใน Render ทุกตัวอักษร
5. Publish เกม แล้วเข้าเซิร์ฟเวอร์จริงเพื่อทดสอบ
6. ปิด/ลบ Recorder รุ่นเก่าที่ส่งข้อมูลซ้ำ

## 3) ใช้งาน

- เปิดหน้าเว็บและกรอก `ADMIN_TOKEN`
- Camera Wall แสดงผู้เล่นออนไลน์สูงสุด 9 ช่องในหน้าแรก
- กด OPEN หรือช่องกล้องเพื่อขยายมุมกล้อง 3D
- กด `โหลดคลิปวันนี้` เพื่อดึงข้อมูลย้อนหลังของผู้เล่นที่เลือก
- ลาก Timeline, กดเล่น/หยุด และเลือกความเร็ว 0.5x–4x
- กล้องหมุนด้วยการลากเมาส์/นิ้ว และซูมด้วย Scroll/Pinch

## 4) Daily Reset และข้อจำกัด

- วันของระบบอิงเวลา `Asia/Bangkok` (UTC+7)
- เมื่อขึ้นวันใหม่ ระบบล้างข้อมูลวันก่อนจากฐานข้อมูลและเริ่มบันทึกวันใหม่
- เก็บเฉพาะวันปัจจุบัน ไม่ใช่ archive ถาวร
- ต้องมี `DATABASE_URL` เพื่อเก็บ Replay ข้ามการ restart/redeploy ของ Render; ถ้าไม่มีจะเป็น memory-only และข้อมูลย้อนหลังหายเมื่อ process restart
- Replay เป็นการสร้างภาพ 3D จากตำแหน่ง/การหมุน/สถานะที่ Roblox Server ส่งทุก 1 วินาที ไม่ใช่ไฟล์ MP4 หรือภาพหน้าจอจริง
- การบันทึกข้อมูลผู้เล่นออนไลน์ต้องให้ Roblox server ส่ง snapshot สำเร็จและต้องเปิด HTTP Requests
- 3D renderer ใช้ Three.js CDN; browser ต้องเข้าถึง `cdn.jsdelivr.net` ได้

## 5) เชื่อมระบบ Combat

Recorder สร้าง `ServerStorage.LiveMonitorCombatEvent` เป็น BindableEvent หากต้องการให้หน้าจอ Events แสดง hit ที่ยืนยันจาก server ให้เพิ่มการ Fire จาก combat server script หลังยืนยัน hit สำเร็จ เช่น:

```lua
local ServerStorage = game:GetService("ServerStorage")
local combatLog = ServerStorage:WaitForChild("LiveMonitorCombatEvent")
-- เรียกหลัง server ตรวจสอบการโจมตีสำเร็จเท่านั้น
combatLog:Fire(attackerPlayer, targetPlayer, damageAmount, distanceStuds, "Punch hit confirmed")
```

อย่า Fire จาก LocalScript หรือใช้ข้อมูลจาก client เป็นหลักฐานตัดสินแบน
