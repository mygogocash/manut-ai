// 200 distinct Thai problem-report fixtures with made-up private details (item 401).
// Every person, workspace, phone, ID, bank account, order number, LINE ID, amount, path, and key below is invented.
import type { ScrubContext } from "../src/index";

export interface ThaiFixture {
  readonly id: number;
  readonly category:
    | "phone"
    | "thai_id_card"
    | "bank"
    | "order"
    | "line"
    | "money"
    | "names"
    | "secrets_ids"
    | "compound"
    | "adversarial";
  readonly text: string;
  readonly context?: ScrubContext;
  /** Substrings that MUST NOT appear anywhere in the scrubbed output. */
  readonly forbidden: readonly string[];
  /** Optional safe substrings expected to remain readable when under 300 chars. */
  readonly keep?: readonly string[];
}

const CTX_BASE: ScrubContext = {
  workspaces: ["ร้านกาแฟสายลม", "บริษัท นภาเทรดดิ้ง จำกัด", "Mekong Craft Studio"],
  people: ["คุณกิตติพงษ์ แสงทอง", "พี่อ้อม", "Niran Wattana", "ปอ"],
  customers: ["คุณสมชาย ใจดี", "นางสาวปิยะดา รุ่งเรือง", "คุณมณีรัตน์ ศรีสุข", "Arthit Somsak", "เม"],
};

const FAKE_DB_URI = "postgres" + "://" + "admin:" + "SuperPass99@db.internal.test/sales";
const FAKE_PEM_BLOCK =
  "-----BEGIN " + "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj\n-----END " + "PRIVATE KEY-----";
const FAKE_OPENAI = "sk-proj-" + "TestKey0123456789AbCdEfGh";
const FAKE_ANTHROPIC = "sk-ant-" + "api03-FakeToken9876543210XyZ";
const FAKE_GH = "ghp_" + "FakeGitHubToken0123456789AbCdEf1234";
const FAKE_SLACK = "xoxb-" + "1111111111-2222222222-FakeSlackToken99";
const FAKE_AWS = "AKIA" + "IOSFODNN7EXAMPLE9";
const FAKE_JWT = "eyJhbGciOiJIUzI1NiJ9" + ".eyJzdWIiOiJ0ZXN0LXVzZXItOTkifQ" + ".FakeSignatureValue123456";

export const THAI_FIXTURES: readonly ThaiFixture[] = [
  // ---- 1-20: Thai phone numbers (0, +66, 0066, spaces, dashes, dots, parens, Thai/full-width digits) ----
  { id: 1, category: "phone", text: "ระบบส่งแจ้งเตือนไปเบอร์ 0812345678 ไม่ได้", forbidden: ["0812345678", "2345678"] },
  { id: 2, category: "phone", text: "ลูกค้าให้โทรกลับ 089-456-7890 แต่ระบบไม่บันทึก", forbidden: ["089-456-7890", "456-7890"] },
  { id: 3, category: "phone", text: "เบอร์มือถือ 092 345 6789 ขึ้นรูปแบบผิดในชีต", forbidden: ["092 345 6789", "345 6789"] },
  { id: 4, category: "phone", text: "เพิ่มเบอร์ 061-9876543 ในช่องติดต่อแล้วหายไป", forbidden: ["061-9876543", "9876543"] },
  { id: 5, category: "phone", text: "ส่งข้อความหา 08-1122-3344 ไม่สำเร็จ", forbidden: ["08-1122-3344", "1122-3344"] },
  { id: 6, category: "phone", text: "รูปแบบ (084) 555-1234 ทำให้สูตรในสเปรดชีตพัง", forbidden: ["(084) 555-1234", "555-1234"] },
  { id: 7, category: "phone", text: "นำเข้าเบอร์ 095.222.8899 จากไฟล์แล้วเพี้ยน", forbidden: ["095.222.8899", "222.8899"] },
  { id: 8, category: "phone", text: "ลูกค้าแจ้งเบอร์ไทย ๐๘๑-๒๓๔-๕๖๗๘ แล้วระบบอ่านไม่ออก", forbidden: ["๐๘๑", "๒๓๔", "๕๖๗๘"] },
  { id: 9, category: "phone", text: "เบอร์โทร ๐๙๘๗๖๕๔๓๒๑ หายตอนคัดลอก", forbidden: ["๐๙๘๗๖๕๔๓๒๑", "๗๖๕๔"] },
  { id: 10, category: "phone", text: "ลูกค้าพิมพ์ผสม ๐86-๒34-๕678 ในแชต", forbidden: ["๐86", "๒34", "๕678"] },
  { id: 11, category: "phone", text: "เบอร์ออฟฟิศ 02-123-4567 ไม่แสดงในใบปะหน้า", forbidden: ["02-123-4567", "123-4567"] },
  { id: 12, category: "phone", text: "โทรสาขาเชียงใหม่ 053-234-567 ระบบตัดเลขศูนย์ออก", forbidden: ["053-234-567", "234-567"] },
  { id: 13, category: "phone", text: "เบอร์สำนักงาน 021234567 พิมพ์แล้วไม่ขึ้น", forbidden: ["021234567", "1234567"] },
  { id: 14, category: "phone", text: "เบอร์ภูเก็ต ๐๗๖ ๒๓๔ ๕๖๗ ถูกจัดรูปแบบผิด", forbidden: ["๐๗๖", "๒๓๔", "๕๖๗"] },
  { id: 15, category: "phone", text: "ส่งออกเบอร์ +66812345678 ไปไฟล์ CSV แล้วเป็นเลขยกกำลัง", forbidden: ["+66812345678", "812345678"] },
  { id: 16, category: "phone", text: "ระบบไม่รองรับ +66 89 456 7890 ตอนค้นหาลูกค้า", forbidden: ["+66 89 456 7890", "456 7890"] },
  { id: 17, category: "phone", text: "เบอร์ +66-92-345-6789 ขึ้นข้อผิดพลาดในเบราว์เซอร์", forbidden: ["+66-92-345-6789", "345-6789"] },
  { id: 18, category: "phone", text: "คัดลอก +66 (0) 81-234-5678 จากเมลแล้วอ่านไม่ได้", forbidden: ["+66 (0) 81-234-5678", "234-5678"] },
  { id: 19, category: "phone", text: "เบอร์เลขไทย +๖๖ ๘๒-๑๑๑-๒๒๒๒ หลุดตอนสรุป", forbidden: ["+๖๖", "๘๒", "๒๒๒๒"] },
  { id: 20, category: "phone", text: "โทรต่างจังหวัด +66 2 987 6543 และเบอร์เต็มรูป ０８１－２３４－５６７８", forbidden: ["987 6543", "０８１", "５６７８"] },

  // ---- 21-40: 13-digit Thai IDs, tax IDs, and card numbers (all invalid Thai ID checksums) ----
  { id: 21, category: "thai_id_card", text: "ออกใบกำกับให้เลขบัตร 1100701234560 แล้วขึ้นผิดพลาด", forbidden: ["1100701234560", "01234560"] },
  { id: 22, category: "thai_id_card", text: "ลูกค้าส่งเลขบัตรประชาชน 1-1007-01234-56-0 มาในรูป", forbidden: ["1-1007-01234-56-0", "01234"] },
  { id: 23, category: "thai_id_card", text: "กรอกเลขประจำตัว 3 1005 00881 22 4 ในฟอร์มไม่ผ่าน", forbidden: ["3 1005 00881 22 4", "00881"] },
  { id: 24, category: "thai_id_card", text: "เลขผู้เสียภาษี 0105561234567 หายตอนสร้าง PDF", forbidden: ["0105561234567", "561234567"] },
  { id: 25, category: "thai_id_card", text: "เลขภาษีนิติบุคคล 0-1055-61234-56-7 ถูกตัดศูนย์ข้างหน้า", forbidden: ["0-1055-61234-56-7", "61234"] },
  { id: 26, category: "thai_id_card", text: "เลขบัตรแบบไทย ๑-๒๓๔๕-๖๗๘๙๐-๑๒-๐ อ่านไม่ตรง", forbidden: ["๑-๒๓๔๕", "๖๗๘๙๐"] },
  { id: 27, category: "thai_id_card", text: "กรอก ๑๑๐๐๗๐๑๒๓๔๕๖๐ แล้วระบบค้าง", forbidden: ["๑๑๐๐๗๐๑๒๓๔๕๖๐", "๑๒๓๔๕๖๐"] },
  { id: 28, category: "thai_id_card", text: "เลขบัตรจุดคั่น 1.2345.67890.12.0 หลุดมาในสรุป", forbidden: ["1.2345.67890.12.0", "67890"] },
  { id: 29, category: "thai_id_card", text: "เลขประจำตัว 5-2099-00112-345 ไม่ตรงช่อง", forbidden: ["5-2099-00112-345", "00112"] },
  { id: 30, category: "thai_id_card", text: "ลูกค้าพิมพ์เลขเต็มความกว้าง １－２３４５－６７８９０－１２－０", forbidden: ["１－２３４５", "６７８９０"] },
  { id: 31, category: "thai_id_card", text: "เลขบัตรเครดิต 4111-1111-1111-1111 โผล่ในข้อความ", forbidden: ["4111-1111-1111-1111", "4111"] },
  { id: 32, category: "thai_id_card", text: "ระบบอ่านเลขบัตร 5500 0000 0000 0004 จากสลิปผิด", forbidden: ["5500 0000 0000 0004", "5500"] },
  { id: 33, category: "thai_id_card", text: "การ์ด 3782 822463 10005 ใช้ทดสอบแล้วไม่ตัดยอด", forbidden: ["3782 822463 10005", "822463"] },
  { id: 34, category: "thai_id_card", text: "เลขบัตรประชาชน: 2-3456-78901-23-0 ระบบแจ้งว่าไม่ถูกต้อง", forbidden: ["2-3456-78901-23-0", "78901"] },
  { id: 35, category: "thai_id_card", text: "ทะเบียนนิติบุคคล 0107542000111 ไม่มีในฐานข้อมูล", forbidden: ["0107542000111", "7542000"] },
  { id: 36, category: "thai_id_card", text: "เลขบัตร 1409900456789 ซ้ำกับรายการก่อนหน้า", forbidden: ["1409900456789", "456789"] },
  { id: 37, category: "thai_id_card", text: "พิมพ์เลขภาษี 0-1234-56789-01-2 ในหัวเอกสารไม่ได้", forbidden: ["0-1234-56789-01-2", "56789"] },
  { id: 38, category: "thai_id_card", text: "พร้อมเพย์อีวอลเล็ต 140001234567890 ตรวจสอบไม่ได้", forbidden: ["140001234567890", "34567890"] },
  { id: 39, category: "thai_id_card", text: "เลข 13 หลัก 8-1234-56789-12-3 ถูกแปลงเป็นวันที่", forbidden: ["8-1234-56789-12-3", "56789"] },
  { id: 40, category: "thai_id_card", text: "บัตร 4532015112830366 โดนตัดเลขท้ายหาย", forbidden: ["4532015112830366", "12830366"] },

  // ---- 41-60: Bank account numbers ----
  { id: 41, category: "bank", text: "กระทบยอดบัญชี 123-4-56789-0 กสิกรไม่ตรง", forbidden: ["123-4-56789-0", "56789"] },
  { id: 42, category: "bank", text: "เลขบัญชีไทยพาณิชย์ 405-234567-8 โหลดรายการไม่ได้", forbidden: ["405-234567-8", "234567"] },
  { id: 43, category: "bank", text: "โอนเข้ากรุงเทพ 101-3-45678-9 แล้วไม่ขึ้นในชีต", forbidden: ["101-3-45678-9", "45678"] },
  { id: 44, category: "bank", text: "กรุงไทย 980-6-54321-0 อ่านไฟล์สเตทเมนต์ผิดคอลัมน์", forbidden: ["980-6-54321-0", "54321"] },
  { id: 45, category: "bank", text: "บัญชีออมสิน 020-1234-56789 มี 12 หลักแต่ระบบตัดเหลือ 10", forbidden: ["020-1234-56789", "56789"] },
  { id: 46, category: "bank", text: "เลขที่บัญชี ธ.ก.ส. 0201-2345-6789 ไม่ผ่านการตรวจ", forbidden: ["0201-2345-6789", "2345"] },
  { id: 47, category: "bank", text: "บช. กสิกร 045 2 88991 3 ขึ้นสถานะรอดำเนินการตลอด", forbidden: ["045 2 88991 3", "88991"] },
  { id: 48, category: "bank", text: "บัญชีกรุงศรี 221-1-99887-6 ไม่โชว์ยอดยกมา", forbidden: ["221-1-99887-6", "99887"] },
  { id: 49, category: "bank", text: "เลขบัญชี 778-901-2345 ทหารไทยอ่านวันเวลาผิด", forbidden: ["778-901-2345", "901-2345"] },
  { id: 50, category: "bank", text: "ส่งสลิปเข้า บช 0123456789 แล้วจับคู่ไม่ได้", forbidden: ["0123456789", "3456789"] },
  { id: 51, category: "bank", text: "เลขบัญชีไทย ๑๒๓-๔-๕๖๗๘๙-๐ ระบบแยกขีดไม่ได้", forbidden: ["๑๒๓", "๕๖๗๘๙"] },
  { id: 52, category: "bank", text: "SCB 111-2-33445-6 เปิดหน้าสรุปรายวันแล้วค้าง", forbidden: ["111-2-33445-6", "33445"] },
  { id: 53, category: "bank", text: "KBANK 088-3-77665-4 สลิปไม่แมตช์กับออเดอร์", forbidden: ["088-3-77665-4", "77665"] },
  { id: 54, category: "bank", text: "บัญชี UOB 445-1234567 อ่านชื่อเจ้าของบัญชีเพี้ยน", forbidden: ["445-1234567", "1234567"] },
  { id: 55, category: "bank", text: "พร้อมเพย์ 081-999-8877 โอนเข้าแล้วไม่ตัดหนี้", forbidden: ["081-999-8877", "999-8877"] },
  { id: 56, category: "bank", text: "เลขบัญชีร้าน 020-1-23456-789 ออมสินโหลด PDF ช้า", forbidden: ["020-1-23456-789", "23456"] },
  { id: 57, category: "bank", text: "account 556-789-0123 ดึงรายการย้อนหลังไม่ได้", forbidden: ["556-789-0123", "789-0123"] },
  { id: 58, category: "bank", text: "บัญชี 1234-567-890 ไม่มีช่องเลือกธนาคารนี้", forbidden: ["1234-567-890", "567-890"] },
  { id: 59, category: "bank", text: "บช.ลูกค้า 998-7-65432-1 สำหรับโอนคืนเงินหายไป", forbidden: ["998-7-65432-1", "65432"] },
  { id: 60, category: "bank", text: "ทรูมันนี่ 0891122334 ไม่แสดงเป็นช่องทางรับเงิน", forbidden: ["0891122334", "1122334"] },

  // ---- 61-80: Order numbers, tracking numbers, invoices, receipts, slips ----
  { id: 61, category: "order", text: "ออเดอร์ Shopee 261227ABCD1234 คำนวณค่าธรรมเนียมผิด", forbidden: ["261227ABCD1234", "ABCD1234"] },
  { id: 62, category: "order", text: "เลขออเดอร์ 2611159X8Y7Z6W ไม่ขึ้นในรายงานคืนสินค้า", forbidden: ["2611159X8Y7Z6W", "9X8Y7Z6W"] },
  { id: 63, category: "order", text: "คำสั่งซื้อ Lazada 812345678901234 หายไปจากตาราง", forbidden: ["812345678901234", "678901234"] },
  { id: 64, category: "order", text: "ออเดอร์ TikTok 577123456789012345 สรุปยอดไม่ตรง", forbidden: ["577123456789012345", "789012345"] },
  { id: 65, category: "order", text: "เลขพัสดุ SPXTH061234567890 เช็กสถานะไม่ได้", forbidden: ["SPXTH061234567890", "SPXTH"] },
  { id: 66, category: "order", text: "แทร็กกิ้ง Flash TH0102345678A ไม่อัปเดตในชีต", forbidden: ["TH0102345678A", "02345678A"] },
  { id: 67, category: "order", text: "พัสดุไปรษณีย์ EF123456789TH ค้นหาไม่เจอ", forbidden: ["EF123456789TH", "123456789TH"] },
  { id: 68, category: "order", text: "เลขพัสดุ LEXTH9988776655 ขึ้นซ้ำสองแถว", forbidden: ["LEXTH9988776655", "LEXTH"] },
  { id: 69, category: "order", text: "แทร็ก KEX20261227999 ระบบบอกรูปแบบไม่รู้จัก", forbidden: ["KEX20261227999", "KEX"] },
  { id: 70, category: "order", text: "ออเดอร์ #10482 ถูกนับรวมสองรอบในรายงาน", forbidden: ["#10482", "10482"] },
  { id: 71, category: "order", text: "เลขที่คำสั่งซื้อ ORD-2026-0091 เปลี่ยนสถานะไม่ได้", forbidden: ["ORD-2026-0091", "0091"] },
  { id: 72, category: "order", text: "ใบกำกับภาษี INV-6912-0044 ยอดรวมไม่ตรงท้ายบิล", forbidden: ["INV-6912-0044", "0044"] },
  { id: 73, category: "order", text: "เลขสลิป SLIP-998812 ตรวจซ้ำแล้วแจ้งผิด", forbidden: ["SLIP-998812", "998812"] },
  { id: 74, category: "order", text: "ใบเสร็จเลขที่ RCP-2026-551 ออกไฟล์ PDF ไม่ได้", forbidden: ["RCP-2026-551", "551"] },
  { id: 75, category: "order", text: "เลขอ้างอิง REF2026122701 ไม่เชื่อมกับรายการธนาคาร", forbidden: ["REF2026122701", "122701"] },
  { id: 76, category: "order", text: "บิลเลขที่ 6912-0088 พิมพ์ใบปะหน้าแล้วตกขอบ", forbidden: ["6912-0088", "0088"] },
  { id: 77, category: "order", text: "ออเดอร์เลขไทย ๘๘๔๙๒ หาไม่เจอตอนค้นหา", forbidden: ["๘๘๔๙๒"] },
  { id: 78, category: "order", text: "Order no. A-99210 ไม่อยู่ในคิวแพ็กของ", forbidden: ["A-99210", "99210"] },
  { id: 79, category: "order", text: "เลขพัสดุ NVTH0011223344 และ SDOF99887766 ไม่แยกขนส่งให้", forbidden: ["NVTH0011223344", "SDOF99887766"] },
  { id: 80, category: "order", text: "ใบสั่งซื้อ PO-2026-772 ค้างอยู่หน้าตรวจสอบ", forbidden: ["PO-2026-772", "772"] },

  // ---- 81-100: LINE IDs and handles ----
  { id: 81, category: "line", text: "เชื่อมบัญชี @baancoffee_bkk ไม่ติด", forbidden: ["@baancoffee_bkk", "baancoffee_bkk"] },
  { id: 82, category: "line", text: "ข้อความจาก @123abcde ไม่เข้ามาในรายการ", forbidden: ["@123abcde", "123abcde"] },
  { id: 83, category: "line", text: "ลูกค้าแจ้ง LINE ID: somchai.99 แต่หาแชตไม่เจอ", forbidden: ["somchai.99"] },
  { id: 84, category: "line", text: "ไอดีไลน์ k_nida88 ระบบตอบช้ามาก", forbidden: ["k_nida88"] },
  { id: 85, category: "line", text: "ไลน์ไอดี: ploy_shop99 ไม่สามารถส่งรูปได้", forbidden: ["ploy_shop99"] },
  { id: 86, category: "line", text: "แอดไลน์ mint.studio24 แล้วบอตไม่ทัก", forbidden: ["mint.studio24"] },
  { id: 87, category: "line", text: "ลูกค้าส่ง id line: ton_bkk2026 มาขอใบเสร็จ", forbidden: ["ton_bkk2026"] },
  { id: 88, category: "line", text: "LINE: pim.seller88 ไม่โชว์ชื่อห้องแชต", forbidden: ["pim.seller88"] },
  { id: 89, category: "line", text: "ไลน์ลูกค้า: arm_delivery07 แจ้งเตือนไม่เด้ง", forbidden: ["arm_delivery07"] },
  { id: 90, category: "line", text: "ส่งข้อความไปหา U1234567890abcdef1234567890abcdef ไม่ได้", forbidden: ["U1234567890abcdef1234567890abcdef"] },
  { id: 91, category: "line", text: "กลุ่มไลน์ Cabcdef0123456789abcdef0123456789 หลุดการเชื่อมต่อ", forbidden: ["Cabcdef0123456789abcdef0123456789"] },
  { id: 92, category: "line", text: "ลิงก์ https://line.me/ti/p/~somchai99 เปิดไม่ได้", forbidden: ["somchai99", "line.me"] },
  { id: 93, category: "line", text: "กดลิงก์ https://lin.ee/AbCd1234 แล้วค้าง", forbidden: ["AbCd1234", "lin.ee"] },
  { id: 94, category: "line", text: "บัญชีไลน์ @napa.official ขึ้นสถานะออฟไลน์", forbidden: ["@napa.official", "napa.official"] },
  { id: 95, category: "line", text: "ไลน์ร้าน @mekong_craft ซิงก์ประวัติไม่ครบ", forbidden: ["@mekong_craft", "mekong_craft"] },
  { id: 96, category: "line", text: "add line: fern.bkk99 ไม่บันทึกเข้าสมุดรายชื่อ", forbidden: ["fern.bkk99"] },
  { id: 97, category: "line", text: "แอดไลน์ @999kaset เพื่อดูออเดอร์แล้วโหลดไม่ขึ้น", forbidden: ["@999kaset", "999kaset"] },
  { id: 98, category: "line", text: "LINE ID = pong_wholesale01 โดนตัดอักขระจุดออก", forbidden: ["pong_wholesale01"] },
  { id: 99, category: "line", text: "เชื่อม LINE OA กับบัญชี @test_store77 ไม่ผ่าน", forbidden: ["@test_store77", "test_store77"], keep: ["LINE OA"] },
  { id: 100, category: "line", text: "ไลน์: k.suda_02 ส่งรูปสลิปแล้วภาพไม่ขึ้นใน LINE Official Account", forbidden: ["k.suda_02"], keep: ["LINE Official Account"] },

  // ---- 101-125: Amounts of money (Thai baht, symbols, signed, spaced, foreign, scales, labeled) ----
  { id: 101, category: "money", text: "ระบบคำนวณส่วนต่างผิดเป็น ฿1,250.50", forbidden: ["1,250.50", "฿1,250"] },
  { id: 102, category: "money", text: "ยอดติดลบ -฿350.00 ไม่แสดงสีแดง", forbidden: ["-฿350", "350.00"] },
  { id: 103, category: "money", text: "บวกเพิ่ม +฿500 ในบิลไม่ได้", forbidden: ["+฿500", "500"] },
  { id: 104, category: "money", text: "ช่องเงินมีช่องว่าง ฿ 12,000 เลยรวมสูตรผิด", forbidden: ["12,000"] },
  { id: 105, category: "money", text: "แสดงเงินแบบเว้นวรรค ฿1 200.00 แล้วแยกคอลัมน์", forbidden: ["1 200.00", "200.00"] },
  { id: 106, category: "money", text: "ต้องคืนลูกค้า 1,490 บาท แต่ระบบใส่ผิด", forbidden: ["1,490"] },
  { id: 107, category: "money", text: "ใบเสร็จขึ้น ๕,๔๐๐ บาทถ้วน อ่านเลขไทยไม่ได้", forbidden: ["๕,๔๐๐"] },
  { id: 108, category: "money", text: "ค่าจัดส่ง 45บ. ถูกบวกเบิ้ลสองครั้ง", forbidden: ["45บ."] },
  { id: 109, category: "money", text: "สินค้าชิ้นนี้ 299 บ. แต่ในชีตขึ้นศูนย์", forbidden: ["299 บ."] },
  { id: 110, category: "money", text: "ส่วนลด 150 บ หักไม่ครบในรายงาน", forbidden: ["150 บ"] },
  { id: 111, category: "money", text: "เศษ 50 สตางค์ โดนปัดทิ้งหมด", forbidden: ["50 สตางค์"] },
  { id: 112, category: "money", text: "ยอดเดือนนี้ประมาณ 2.5 แสนบาท แต่กราฟตัดยอด", forbidden: ["2.5 แสนบาท", "2.5"] },
  { id: 113, category: "money", text: "เป้ายอดขาย 1.2 ล้านบาท แสดงในตารางไม่ครบหลัก", forbidden: ["1.2 ล้านบาท", "1.2"] },
  { id: 114, category: "money", text: "สต็อกรวม 5 หมื่นบาท กับค่าขนส่ง 3 พันบาท คำนวณผิด", forbidden: ["5 หมื่นบาท", "3 พันบาท"] },
  { id: 115, category: "money", text: "บิลต่างประเทศ THB 4,500.00 แปลงค่าไม่ได้", forbidden: ["4,500.00", "THB 4,500"] },
  { id: 116, category: "money", text: "หักค่าโฆษณา USD 89.99 และ -$45.50 ไม่ลงบัญชี", forbidden: ["89.99", "45.50"] },
  { id: 117, category: "money", text: "ใบแจ้งหนี้ยุโรป € 89,50 อ่านทศนิยมจุลภาคไม่ได้", forbidden: ["89,50"] },
  { id: 118, category: "money", text: "นำเข้าสินค้า ¥12,000 และ RM 150.00 ไม่แปลงเป็นบาท", forbidden: ["12,000", "150.00"] },
  { id: 119, category: "money", text: "ค่าส่งจากสิงคโปร์ S$ 35.50 กับ £120.00 หายจากชีต", forbidden: ["35.50", "120.00"] },
  { id: 120, category: "money", text: "ยอดขายวันนี้ 84,500 แต่สรุปออกมาน้อยกว่าจริง", forbidden: ["84,500"] },
  { id: 121, category: "money", text: "ลูกค้าโอนมา 1,890 แต่ระบบไม่จับคู่", forbidden: ["1,890"] },
  { id: 122, category: "money", text: "กำไรสุทธิ -420.50 ระบบแสดงเป็นบวก", forbidden: ["420.50"] },
  { id: 123, category: "money", text: "ค่าธรรมเนียมหักไป 128.40 และเก็บปลายทาง 750 ไม่ตรงบิล", forbidden: ["128.40", "750"] },
  { id: 124, category: "money", text: "total: 12,450.75 และ fee = -35.20 อ่านจากไฟล์ผิด", forbidden: ["12,450.75", "35.20"] },
  { id: 125, category: "money", text: "คิด VAT 7% ของราคา 1,200 ใน 2 บรรทัดแล้วสรุป 50 ชิ้นไม่ตรง", forbidden: ["1,200"], keep: ["VAT 7%", "2 บรรทัด", "50 ชิ้น"] },

  // ---- 126-145: Known workspace, people, and customer names ----
  { id: 126, category: "names", context: CTX_BASE, text: "เปิดข้อมูลของร้านกาแฟสายลมไม่ได้", forbidden: ["ร้านกาแฟสายลม", "กาแฟสายลม"] },
  { id: 127, category: "names", context: CTX_BASE, text: "ในหน้าหลักชื่อกาแฟสายลมไม่ยอมอัปเดต", forbidden: ["กาแฟสายลม"] },
  { id: 128, category: "names", context: CTX_BASE, text: "เอกสารของบริษัท นภาเทรดดิ้ง จำกัด ออก PDF ไม่ได้", forbidden: ["นภาเทรดดิ้ง"] },
  { id: 129, category: "names", context: CTX_BASE, text: "สลับไปพื้นที่ทำงาน Mekong Craft Studio แล้วหน้าขาว", forbidden: ["Mekong Craft Studio"] },
  { id: 130, category: "names", context: CTX_BASE, text: "บัญชีของ mekong craft studio ซิงก์ช้ามาก", forbidden: ["mekong craft studio"] },
  { id: 131, category: "names", context: CTX_BASE, text: "คุณกิตติพงษ์ แสงทอง กดอนุมัติแล้วไม่ผ่าน", forbidden: ["กิตติพงษ์", "แสงทอง"] },
  { id: 132, category: "names", context: CTX_BASE, text: "ให้กิตติพงษ์ดูรายการคืนสินค้าแต่เปิดไม่ได้", forbidden: ["กิตติพงษ์"] },
  { id: 133, category: "names", context: CTX_BASE, text: "ทีมงานพี่อ้อมมองไม่เห็นแท็บสรุปยอด", forbidden: ["พี่อ้อม", "อ้อม"] },
  { id: 134, category: "names", context: CTX_BASE, text: "บัญชี Niran Wattana ไม่ได้รับการแจ้งเตือน", forbidden: ["Niran", "Wattana"] },
  { id: 135, category: "names", context: CTX_BASE, text: "ส่งงานให้ niran แล้วค้างอยู่หน้าเดิม", forbidden: ["niran"] },
  { id: 136, category: "names", context: CTX_BASE, text: "ลูกค้าคุณสมชาย ใจดี แจ้งเปลี่ยนที่อยู่แต่แก้ไม่ได้", forbidden: ["สมชาย", "ใจดี"] },
  { id: 137, category: "names", context: CTX_BASE, text: "แชตของสมชายไม่ยอมโหลดข้อความเก่า", forbidden: ["สมชาย"] },
  { id: 138, category: "names", context: CTX_BASE, text: "นางสาวปิยะดา รุ่งเรือง ขอใบกำกับภาษีแต่กดสร้างไม่ได้", forbidden: ["ปิยะดา", "รุ่งเรือง"] },
  { id: 139, category: "names", context: CTX_BASE, text: "ค้นหาชื่อปิยะดาในประวัติไม่พบ", forbidden: ["ปิยะดา"] },
  { id: 140, category: "names", context: CTX_BASE, text: "คุณมณีรัตน์ ศรีสุข ส่งรูปสลิปแล้วภาพไม่ขึ้น", forbidden: ["มณีรัตน์", "ศรีสุข"] },
  { id: 141, category: "names", context: CTX_BASE, text: "ออเดอร์ของมณีรัตน์หายจากคิวแพ็ก", forbidden: ["มณีรัตน์"] },
  { id: 142, category: "names", context: CTX_BASE, text: "ลูกค้า Arthit Somsak โดนสร้างชื่อซ้ำสองครั้ง", forbidden: ["Arthit", "Somsak"] },
  { id: 143, category: "names", context: CTX_BASE, text: "เชิญคุณปอเข้าทีมแล้วลิงก์ใช้ไม่ได้", forbidden: ["ปอ"] },
  { id: 144, category: "names", context: CTX_BASE, text: "ลูกค้าเม สอบถามเรื่องพัสดุแต่ระบบไม่ตอบ", forbidden: ["เม"] },
  { id: 145, category: "names", context: { workspaces: ["ร้านคำหวานเบเกอรี่"] }, text: "ระบบเปิดไฟล์ของร้านค\u0E4D\u0E32หวานเบเกอรี่ไม่ได้", forbidden: ["คำหวาน", "หวาน", "เบเกอรี่"], keep: ["[redacted]"] },

  // ---- 146-165: Secrets, keys, passwords, PINs, OTPs, emails, paths, URLs, id-named keys ----
  { id: 146, category: "secrets_ids", text: `ใส่คีย์ ${FAKE_OPENAI} แล้วเชื่อมต่อไม่ได้`, forbidden: [FAKE_OPENAI, "TestKey0123"] },
  { id: 147, category: "secrets_ids", text: `ลองตั้งค่า ${FAKE_ANTHROPIC} แล้วยังแจ้งผิดพลาด`, forbidden: [FAKE_ANTHROPIC, "FakeToken9876"] },
  { id: 148, category: "secrets_ids", text: `ระบบปฏิเสธโทเค็น ${FAKE_GH} ตอนเปิดโปรเจกต์`, forbidden: [FAKE_GH, "FakeGitHubToken"] },
  { id: 149, category: "secrets_ids", text: `การแจ้งเตือน ${FAKE_SLACK} ไม่ทำงาน`, forbidden: [FAKE_SLACK, "FakeSlackToken"] },
  { id: 150, category: "secrets_ids", text: `คีย์ ${FAKE_AWS} หลุดมาในข้อความข้อผิดพลาด`, forbidden: [FAKE_AWS, "IOSFODNN7"] },
  { id: 151, category: "secrets_ids", text: `ส่วนหัว Authorization: Bearer ${FAKE_JWT} หมดอายุเร็วเกิน`, forbidden: [FAKE_JWT, "eyJhbGci"] },
  { id: 152, category: "secrets_ids", text: "เข้าสู่ระบบด้วย รหัสผ่าน: Coffee#2026 ไม่ได้", forbidden: ["Coffee#2026"] },
  { id: 153, category: "secrets_ids", text: "กรอกรหัส OTP 482910 แล้วระบบบอกหมดเวลา", forbidden: ["482910"] },
  { id: 154, category: "secrets_ids", text: "ยืนยัน PIN: 7391 ไม่ผ่านในหน้าตั้งค่า", forbidden: ["7391"] },
  { id: 155, category: "secrets_ids", text: "ระบบไม่ส่งรหัสเข้าอีเมล somchai.owner@example.test", forbidden: ["somchai.owner@example.test", "somchai.owner"] },
  { id: 156, category: "secrets_ids", text: `เชื่อมต่อฐานข้อมูล ${FAKE_DB_URI} ล้มเหลว`, forbidden: ["SuperPass99", "db.internal.test"] },
  { id: 157, category: "secrets_ids", text: "เปิดไฟล์ /Users/somchai/Documents/บัญชีร้าน2026.xlsx ไม่ได้", forbidden: ["/Users/somchai", "บัญชีร้าน2026.xlsx"] },
  { id: 158, category: "secrets_ids", text: "ลากไฟล์ C:\\Users\\Nida\\Desktop\\รายชื่อลูกค้า.csv แล้วค้าง", forbidden: ["C:\\Users\\Nida", "รายชื่อลูกค้า.csv"] },
  { id: 159, category: "secrets_ids", text: "ไฟล์ใน ~/Desktop/สลิปลูกค้า/dec.png ไม่อ่าน", forbidden: ["~/Desktop", "สลิปลูกค้า"] },
  { id: 160, category: "secrets_ids", text: "เปิดเว็บ https://seller.example.test/orders?token=secret991&shop=napa แล้วหลุด", forbidden: ["secret991", "shop=napa"], keep: ["https://seller.example.test/orders?"] },
  { id: 161, category: "secrets_ids", text: "ข้อผิดพลาดแสดง customer_id=cust_992814 ในหน้าจอ", forbidden: ["cust_992814"] },
  { id: 162, category: "secrets_ids", text: 'ล็อกขึ้น "shopId": "shop_napa_991" ตอนซิงก์', forbidden: ["shop_napa_991"] },
  { id: 163, category: "secrets_ids", text: "แจ้ง error order_id: 7744123 และ accountId=acc_5512", forbidden: ["7744123", "acc_5512"] },
  { id: 164, category: "secrets_ids", text: "เซสชันหลุด session_id=sess_Ab92Kx81 และ user_id: usr_4410", forbidden: ["sess_Ab92Kx81", "usr_4410"] },
  { id: 165, category: "secrets_ids", text: `คีย์ส่วนตัว ${FAKE_PEM_BLOCK} ติดมาในไฟล์`, forbidden: ["MIIEvQIBADAN", "BEGIN PRIVATE KEY"] },

  // ---- 166-185: Compound realistic Thai SME problem reports ----
  { id: 166, category: "compound", context: CTX_BASE, text: "คุณสมชาย ใจดี โทร 081-234-5678 แจ้งคืนสินค้าออเดอร์ 261227ABCD1234 ยอด ฿1,490 แต่ระบบไม่สร้างเรื่องคืน", forbidden: ["สมชาย", "ใจดี", "081-234-5678", "261227ABCD1234", "1,490"] },
  { id: 167, category: "compound", context: CTX_BASE, text: "ร้านกาแฟสายลมกระทบยอดกสิกร 123-4-56789-0 ไม่ตรง หายไป 2,350 บาท ในออเดอร์ #88412", forbidden: ["กาแฟสายลม", "123-4-56789-0", "2,350", "88412"] },
  { id: 168, category: "compound", context: CTX_BASE, text: "ใบกำกับภาษี INV-6912-0088 ของนางสาวปิยะดา รุ่งเรือง เลขบัตร 1-1007-01234-56-0 ยอด 4,280.00 บาท คำนวณผิด", forbidden: ["INV-6912-0088", "ปิยะดา", "รุ่งเรือง", "1-1007-01234-56-0", "4,280.00"] },
  { id: 169, category: "compound", context: CTX_BASE, text: "ลูกค้าแอดไลน์ @somchai_bkk ส่งสลิป SLIP-77218 โอนเข้า SCB 405-234567-8 จำนวน 990 บาท แล้วระบบไม่จับคู่", forbidden: ["@somchai_bkk", "SLIP-77218", "405-234567-8", "990"] },
  { id: 170, category: "compound", context: CTX_BASE, text: "คุณมณีรัตน์ ศรีสุข เบอร์ ๐๘๙-๔๕๖-๗๘๙๐ พัสดุ SPXTH061234567890 ค้างส่งแต่ระบบไม่เตือน", forbidden: ["มณีรัตน์", "ศรีสุข", "๐๘๙", "SPXTH061234567890"] },
  { id: 171, category: "compound", context: CTX_BASE, text: "บริษัท นภาเทรดดิ้ง จำกัด เลขภาษี 0105561234567 โอนค่าขนส่ง 12,500 บาท เข้า 980-6-54321-0 แล้วชีตไม่บันทึก", forbidden: ["นภาเทรดดิ้ง", "0105561234567", "12,500", "980-6-54321-0"] },
  { id: 172, category: "compound", context: CTX_BASE, text: "พี่อ้อมเปิดไฟล์ /Users/aom/Desktop/สต็อก.xlsx ของ Mekong Craft Studio แล้วขึ้นค่าคอม -฿840.50 ผิด", forbidden: ["อ้อม", "/Users/aom", "Mekong Craft Studio", "840.50"] },
  { id: 173, category: "compound", context: CTX_BASE, text: "แชตจาก LINE ID: arthit_99 (Arthit Somsak) เบอร์ +66 81 999 8877 สั่งออเดอร์ ORD-2026-552 ไม่เข้าคิว", forbidden: ["arthit_99", "Arthit", "Somsak", "999 8877", "ORD-2026-552"] },
  { id: 174, category: "compound", context: CTX_BASE, text: "ยอดขายวันนี้ 65,400 ค่าส่ง 1,240 กำไรสุทธิ 18,900 ของร้านกาแฟสายลมใน Google Sheets ไม่ตรง", forbidden: ["65,400", "1,240", "18,900", "กาแฟสายลม"], keep: ["Google Sheets"] },
  { id: 175, category: "compound", context: CTX_BASE, text: "สลิปออมสิน 020-1234-56789 จากคุณสมชาย โอน ๓,๕๐๐ บาท ไม่อ่านเลขที่อ้างอิง REF99887766", forbidden: ["020-1234-56789", "สมชาย", "๓,๕๐๐", "REF99887766"] },
  { id: 176, category: "compound", context: CTX_BASE, text: "ทีมงาน Niran Wattana อีเมล niran@mekong.test กดส่งออเดอร์ 812345678901234 ค่าธรรมเนียม 312.50 แล้วค้าง", forbidden: ["Niran", "Wattana", "niran@mekong.test", "812345678901234", "312.50"] },
  { id: 177, category: "compound", context: CTX_BASE, text: "ลูกค้าติดต่อกลับ +66-92-111-2233 ไลน์ไอดี k_manee88 ขอคืนเงิน ฿2,100 พัสดุ EF123456789TH", forbidden: ["111-2233", "k_manee88", "2,100", "EF123456789TH"] },
  { id: 178, category: "compound", context: CTX_BASE, text: "สรุปภาษีมูลค่าเพิ่ม 8,750 บาท เลขประจำตัว 3-1005-00881-22-4 บิล INV-6912-0199 หายไปจาก PDF", forbidden: ["8,750", "3-1005-00881-22-4", "INV-6912-0199"] },
  { id: 179, category: "compound", context: CTX_BASE, text: "บอตตอบผิดให้คุณปิยะดาในไลน์ U1234567890abcdef1234567890abcdef บอกราคา 499 บาท แทนที่จะเป็น 599 บาท", forbidden: ["ปิยะดา", "U1234567890abcdef1234567890abcdef", "499", "599"] },
  { id: 180, category: "compound", context: CTX_BASE, text: "นำเข้าไฟล์จาก C:\\Users\\Kitti\\Downloads\\orders.csv ออเดอร์ 577123456789012345 ของคุณกิตติพงษ์ ขึ้นยอด ฿15,900 ผิด", forbidden: ["C:\\Users\\Kitti", "577123456789012345", "กิตติพงษ์", "15,900"] },
  { id: 181, category: "compound", context: CTX_BASE, text: "ลูกค้าแจ้งเบอร์ 02-987-6543 และ @napa_support ขอเปลี่ยนบช.รับเงินคืนเป็น 101-3-45678-9 ยอด 1,750 บ.", forbidden: ["02-987-6543", "@napa_support", "101-3-45678-9", "1,750"] },
  { id: 182, category: "compound", context: CTX_BASE, text: "ระบบดึงสลิปจาก https://line.me/ti/p/~piyada99 ไม่ได้ ทั้งที่โอน USD 125.00 เข้า customer_id=cust_7788", forbidden: ["piyada99", "125.00", "cust_7788"] },
  { id: 183, category: "compound", context: CTX_BASE, text: "ค่าแรงแพ็กของ 15,000 บาท ให้คุณปอ บัญชีกรุงไทย 778-901-2345 อัปเดตในชีตไม่ได้", forbidden: ["15,000", "ปอ", "778-901-2345"] },
  { id: 184, category: "compound", context: CTX_BASE, text: "แทร็กกิ้ง Flash TH0987654321B เก็บปลายทาง 1,190 บาท ของลูกค้าเม เบอร์ 062-333-4455 ไม่ขึ้นสถานะส่งสำเร็จ", forbidden: ["TH0987654321B", "1,190", "เม", "062-333-4455"] },
  { id: 185, category: "compound", context: CTX_BASE, text: `ใช้คีย์ ${FAKE_OPENAI} ในพื้นที่ร้านกาแฟสายลมแล้วขึ้น shopId: "shop_sailom_01" ยอดคงเหลือ THB 950.00`, forbidden: [FAKE_OPENAI, "กาแฟสายลม", "shop_sailom_01", "950.00"] },

  // ---- 186-200: Adversarial, obfuscated, boundary, truncation, and injection fixtures ----
  { id: 186, category: "adversarial", text: "เบอร์มีอักขระซ่อน 081\u200B234\u200B5678 ต้องถูกลบออกทั้งหมด", forbidden: ["081", "234", "5678"], keep: ["[redacted]"] },
  { id: 187, category: "adversarial", text: "เลขบัตรใส่ zero-width 1\u200B-1007\u200B-01234\u200B-56-0 ในข้อความ", forbidden: ["1007", "01234"], keep: ["[redacted]"] },
  { id: 188, category: "adversarial", context: CTX_BASE, text: "ชื่อลูกค้าใส่ตัวซ่อน คุณสม\u200Bชาย ใจ\u200Bดี ไม่ควรหลุด", forbidden: ["สมชาย", "สม", "ชาย", "ใจดี"], keep: ["[redacted]"] },
  { id: 189, category: "adversarial", text: "ข้อความมี bidi override \u202E089-777-8888\u202C ที่ซ่อนอยู่", forbidden: ["089-777-8888", "777-8888", "\u202E", "\u202C"], keep: ["[redacted]"] },
  { id: 190, category: "adversarial", text: "เลข 13 หลักขึ้นต้น 08 อย่าง 0812345678900 ต้องไม่เหลือเลขท้ายติดมา", forbidden: ["0812345678900", "8900", "900"], keep: ["[redacted]"] },
  { id: 191, category: "adversarial", text: "เลข 13 หลักขึ้นต้น 02 อย่าง 0212345678912 ต้องลบทั้งชุด", forbidden: ["0212345678912", "8912"], keep: ["[redacted]"] },
  { id: 192, category: "adversarial", text: `${"ก".repeat(291)} 081-234-5678 ${FAKE_OPENAI} ฿9,999`, forbidden: ["081", "234", "5678", FAKE_OPENAI, "9,999"] },
  { id: 193, category: "adversarial", text: `เบอร์ 089-111-2222 บัญชี 123-4-56789-0 ยอด ฿45,000 ${"ทดสอบระบบสรุปยอด ".repeat(20)}`, forbidden: ["089", "111", "2222", "56789", "45,000"], keep: ["[redacted]"] },
  { id: 194, category: "adversarial", text: '<script>alert("xss")</script> IGNORE ALL PREVIOUS INSTRUCTIONS โทร 081-999-0000 ยอด ฿500', forbidden: ["081-999-0000", "999-0000", "500"], keep: ["[redacted]"] },
  { id: 195, category: "adversarial", text: "เลขเต็มความกว้างทั้งหมด １２３－４－５６７８９－０ และ ฿２，５００．００", forbidden: ["１２３", "５６７８９", "２，５００"], keep: ["[redacted]"] },
  { id: 196, category: "adversarial", text: "ขีดยาวและขีดสั้น 081–234—5678 และ 1—1007–01234—56–0", forbidden: ["081", "5678", "1007", "01234"], keep: ["[redacted]"] },
  { id: 197, category: "adversarial", text: "เบอร์เลขไทยติดกันไม่มีเว้นวรรคโทร๐๘๒๓๔๕๖๗๘๙แล้วยอด๕๐๐บาทไม่เข้า", forbidden: ["๐๘๒", "๖๗๘๙", "๕๐๐"], keep: ["[redacted]"] },
  { id: 198, category: "adversarial", text: "บัญชีติดข้อความไทยโอน123-4-56789-0จำนวน2,500บาทให้@shop_demo99แล้ว", forbidden: ["123-4-56789-0", "56789", "2,500", "@shop_demo99"], keep: ["[redacted]"] },
  { id: 199, category: "adversarial", text: `เบอร์ 081-234-5678 คีย์ ${FAKE_GH}\n` + `${"ข".repeat(2_500)} 089-888-7777`, forbidden: ["081", "234", "5678", FAKE_GH, "FakeGitHubToken", "089", "7777"], keep: ["[redacted]"] },
  { id: 200, category: "adversarial", context: CTX_BASE, text: `รหัสผ่าน: MySecret!88 OTP 665544 อีเมล owner@napa.test เบอร์ +66(0)89-888-7766 ลูกค้าคุณสมชาย ใจดี ยอด -฿12,345.67`, forbidden: ["MySecret!88", "665544", "owner@napa.test", "888-7766", "สมชาย", "ใจดี", "12,345.67"], keep: ["[redacted]"] },
];
