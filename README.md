# DUCK CITY Evidence Control (Neon + Render + UptimeRobot)

เว็บ Dashboard สำหรับจัดการเคส หลักฐาน Audit Log และ Player Replay จากข้อมูลที่ Roblox Server บันทึกจริง

## เทคโนโลยี
- Frontend: HTML / CSS / JavaScript + Three.js
- Backend: Node.js + Express
- Database: Neon PostgreSQL (`pg`)
- Roblox integration: Luau + HttpService
- Uptime monitoring: UptimeRobot (HTTP monitor)

## 1) ตั้งค่า Neon
1. สมัคร/เข้าใช้งาน https://neon.tech แล้วสร้าง Project
2. เลือก PostgreSQL และ Region ที่ใกล้ผู้เล่น/Render มากที่สุด
3. เปิด SQL Editor แล้วรันไฟล์ `schema.sql` ทั้งหมด
4. ไปที่ Dashboard ของ Neon > Connect แล้วคัดลอก connection string แบบ pooled (มี `-pooler` ใน hostname ถ้ามีให้เลือก)
5. เก็บ connection string ไว้เป็นความลับ ห้ามใส่ในหน้าเว็บหรือ Roblox Script

## 2) Deploy บน Render
1. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้เข้า GitHub repository
2. Render > New > Web Service แล้วเลือก repository
3. Runtime / Language: **Node**
4. Build Command: `npm install`
5. Start Command: `npm start`
6. เพิ่ม Environment Variables:
   - `DATABASE_URL` = Neon pooled connection string
   - `DATABASE_SSL` = `true`
   - `DB_POOL_MAX` = `5`
   - `ROBLOX_API_SECRET` = สุ่ม secret ยาว ๆ
   - `ADMIN_TOKEN` = สุ่ม token ยาว ๆ อีกชุดหนึ่ง
   - ไม่จำเป็นต้องกำหนด `PORT` บน Render เพราะ Render กำหนดให้อัตโนมัติ
7. Deploy และทดสอบ `https://ชื่อบริการ.onrender.com/api/health`
   - ปกติควรได้ HTTP 200 และ JSON มี `ok: true`, `database: "online"`

## 3) ตั้งค่า UptimeRobot
1. เข้า https://uptimerobot.com แล้ว Login
2. กด Add New Monitor
3. Monitor Type: **HTTP(s)**
4. Friendly Name: `DUCK CITY Evidence API`
5. URL: `https://ชื่อบริการ.onrender.com/api/health`
6. Monitoring Interval: เลือก 5 minutes (หรือค่าที่บัญชีรองรับ)
7. กด Create Monitor

UptimeRobot ใช้ตรวจสอบ/แจ้งเตือนเมื่อ API หรือฐานข้อมูลไม่ตอบสนอง การ ping อาจช่วยให้ Render Free ตื่นเมื่อมีการเรียก แต่ไม่รับประกันว่าจะป้องกันการ Sleep และไม่ใช่ระบบสำรองข้อมูล

## 4) เชื่อม Roblox
1. เปิด Game Settings > Security > Allow HTTP Requests
2. วาง `roblox/ServerScriptService/EvidenceRecorder.server.lua` ใน `ServerScriptService`
3. แก้ `API_BASE` เป็น URL Render ของคุณ เช่น `https://duck-city-evidence-api.onrender.com`
4. แก้ `API_SECRET` ให้ตรงกับ Environment Variable `ROBLOX_API_SECRET` บน Render
5. Publish เกม

Recorder เก็บ CFrame จาก `HumanoidRootPart` ฝั่ง Server ทุก 0.5 วินาที และส่งเป็น batch ไป API โดยตรง ไม่เข้าถึงกล้อง หน้าจอ หรือข้อมูลส่วนตัวของผู้เล่น

## 5) เข้า Admin Dashboard
หน้าเว็บใช้ bootstrap token สำหรับเริ่มต้นทดสอบ เปิด Developer Console ใน Browser แล้วรัน:
```js
sessionStorage.setItem("dc_admin_token", "ค่า ADMIN_TOKEN ของคุณ");
location.reload();
```
อย่าแชร์ token นี้หรือฝังใน public frontend สำหรับใช้งานจริงหลายแอดมิน ควรเพิ่มระบบบัญชี, role, MFA และ session expiry

## API
- `GET /api/health` — Health check สำหรับ UptimeRobot (ตรวจ DB ด้วย)
- `POST /api/roblox/positions` — รับตำแหน่งจาก Roblox Server (secret)
- `POST /api/roblox/events` — รับเหตุการณ์จาก Roblox Server (secret)
- `GET /api/cases` — รายการคดี (Admin token)
- `POST /api/cases` — สร้างคดี
- `PATCH /api/cases/:id/status` — เปลี่ยนสถานะ
- `GET /api/cases/:id/evidence` — ดูหลักฐาน
- `POST /api/cases/:id/evidence` — เพิ่มหลักฐาน
- `GET /api/cases/:id/timeline` — ข้อมูล Replay
- `GET /api/admin/audit` — ประวัติ Admin

## ข้อควรทราบ
- ไม่มี Supabase dependency หรือ Supabase environment variable แล้ว
- ไม่เปิด endpoint สำหรับลบหลักฐาน
- ตำแหน่งทุก 0.5 วินาทีมีปริมาณข้อมูลสูง ควรตั้ง retention/partition และสำรองข้อมูลก่อนเปิดใช้งานจริง
- Admin auth ในชุดนี้เป็น token เดียวสำหรับเริ่มต้น ไม่ใช่ระบบบัญชี production
- Replay เป็น viewer พื้นฐานที่แสดง marker 3D; ยังไม่ได้สร้าง Roblox Avatar แบบเต็ม
- หลักฐานในเวอร์ชันนี้เป็น metadata ไม่ใช่ระบบอัปโหลดไฟล์แนบ
