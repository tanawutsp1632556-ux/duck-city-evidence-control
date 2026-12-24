# DUCK CITY Live Monitor V2

เปลี่ยนจาก Evidence/Case/Replay เป็นหน้าจอ Live Monitor สำหรับดูผู้เล่นใน Roblox แบบเรียลไทม์

## โครงสร้าง
- `server.js` — Express API + WebSocket
- `public/index.html` — Dashboard + Three.js 3D world
- `roblox/ServerScriptService/LiveMonitorRecorder.server.lua` — ส่งตำแหน่งผู้เล่นจาก Roblox Server
- `package.json` — dependencies

## 1. GitHub / Render
อัปโหลดไฟล์และโฟลเดอร์ทั้งหมดในโปรเจกต์นี้เข้า GitHub repository เดิม (รวมโฟลเดอร์ `public` และ `roblox`)

Render Web Service:
- Runtime: Node
- Build: `npm install`
- Start: `npm start`

Environment Variables:
- `ROBLOX_API_SECRET` = secret ยาวและสุ่ม
- `ADMIN_TOKEN` = token แอดมินอีกชุดหนึ่ง
- `LIVE_TTL_MS` = `15000` (optional)

หมายเหตุ: เวอร์ชัน Live Monitor นี้ใช้หน่วยความจำของ Render สำหรับสถานะผู้เล่นปัจจุบัน ไม่ต้องใช้ Neon ในการส่งตำแหน่งสด แต่สามารถเก็บ Neon Project เดิมไว้ได้ ไม่ต้องลบฐานข้อมูลเดิม

## 2. UptimeRobot
ตั้ง HTTP(s) Monitor ไปที่:
`https://YOUR-RENDER-SERVICE.onrender.com/api/health`

Health endpoint ส่ง HTTP 200 เมื่อ API ทำงาน ไม่ได้ยืนยันว่ามีผู้เล่นออนไลน์

## 3. Roblox
1. Roblox Studio > Game Settings > Security > เปิด Allow HTTP Requests
2. วาง `LiveMonitorRecorder.server.lua` ใน `ServerScriptService`
3. แก้ `API_BASE` เป็น URL Render จริง ห้ามมี `/` ปิดท้าย
4. ใส่ `API_SECRET` ให้ตรงกับ `ROBLOX_API_SECRET` ใน Render ทุกตัวอักษร
5. Publish เกมและเปิดเซิร์ฟเวอร์ใหม่

ส่งตำแหน่งจาก `HumanoidRootPart` ทุก 1 วินาทีเป็น batch เดียวต่อเซิร์ฟเวอร์

## 4. เปิดหน้าเว็บ
เปิด URL Render:
`https://YOUR-RENDER-SERVICE.onrender.com`

กรอกค่า `ADMIN_TOKEN` ที่ตั้งไว้ใน Render เพื่อเชื่อมต่อ Live Monitor

## 5. ทดสอบ
- เปิดเกม Roblox ในเซิร์ฟเวอร์ที่ Publish แล้ว
- เปิดหน้าเว็บ Live Monitor
- ควรเห็นรายชื่อผู้เล่นและตัวละครจำลอง 3D
- เลือกผู้เล่นในรายการเพื่อโฟกัสกล้องและดูพิกัด/ความเร็ว/เลือด/ทีม
- เมื่อผู้เล่นออกจากเกม รายชื่อจะหายไป

## ข้อจำกัดสำคัญ
- 3D viewer สร้างตัวละครจำลองจากตำแหน่งและทิศทาง ไม่ใช่ Roblox avatar mesh จริง และไม่ใช่ภาพหน้าจอเกม
- ไม่มีระบบดูผ่านกล้องส่วนตัวหรือจับภาพหน้าจอผู้เล่น
- Live state อยู่ใน RAM ของ Render: หลัง restart/deploy จะเริ่มว่างและเติมใหม่เมื่อ Roblox ส่ง batch รอบถัดไป
- ถ้า Render Free sleep อยู่ หน้าเว็บจะตื่นเมื่อมี request; UptimeRobot ไม่รับประกันว่าจะป้องกัน sleep
- WebSocket ใช้ one-time ticket อายุ 30 วินาที เพื่อไม่ส่ง admin token ระยะยาวใน URL
- หากเปิดเกมหลาย Place/Server คนละ Render service ไม่ได้รวมกันอัตโนมัติ; ใช้ service เดียวกันเพื่อดูผู้เล่นที่ส่งเข้ามายัง API นี้

## Security
- ห้ามเผยแพร่ `ADMIN_TOKEN` หรือ `ROBLOX_API_SECRET`
- ห้ามใส่ secret ลงใน LocalScript หรือ ReplicatedStorage
- วาง Recorder เฉพาะใน ServerScriptService
