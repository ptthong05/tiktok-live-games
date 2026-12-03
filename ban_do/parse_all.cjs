const fs = require('fs');
const path = require('path');

const rawText = fs.readFileSync(path.join(__dirname, 'raw_questions.txt'), 'utf8');

const PROVINCE_MAP = [
  { header: 'CAO BẰNG', id: 'cao-bang' },
  { header: 'TUYÊN QUANG', id: 'tuyen-quang' },
  { header: 'ĐIỆN BIÊN', id: 'dien-bien' },
  { header: 'LAI CHÂU', id: 'lai-chau' },
  { header: 'SƠN LA', id: 'son-la' },
  { header: 'LÀO CAI', id: 'lao-cai' },
  { header: 'THÁI NGUYÊN', id: 'thai-nguyen' },
  { header: 'LẠNG SƠN', id: 'lang-son' },
  { header: 'QUẢNG NINH', id: 'quang-ninh' },
  { header: 'BẮC NINH', id: 'bac-ninh' },
  { header: 'PHÚ THỌ', id: 'phu-tho' },
  { header: 'HƯNG YÊN', id: 'hung-yen' },
  { header: 'NINH BÌNH', id: 'ninh-binh' },
  { header: 'THANH HÓA', id: 'thanh-hoa' },
  { header: 'NGHỆ AN', id: 'nghe-an' },
  { header: 'HÀ TĨNH', id: 'ha-tinh' },
  { header: 'QUẢNG TRỊ', id: 'quang-tri' },
  { header: 'QUẢNG NGÃI', id: 'quang-ngai' },
  { header: 'GIA LAI', id: 'gia-lai' },
  { header: 'KHÁNH HÒA', id: 'khanh-hoa' },
  { header: 'ĐẮK LẮK', id: 'dak-lak' },
  { header: 'LÂM ĐỒNG', id: 'lam-dong' },
  { header: 'ĐỒNG NAI', id: 'dong-nai' },
  { header: 'TÂY NINH', id: 'tay-ninh' },
  { header: 'ĐỒNG THÁP', id: 'dong-thap' },
  { header: 'VĨNH LONG', id: 'vinh-long' },
  { header: 'AN GIANG', id: 'an-giang' },
  { header: 'CÀ MAU', id: 'ca-mau' },
  { header: 'HÀ NỘI', id: 'ha-noi' },
  { header: 'HẢI PHÒNG', id: 'hai-phong' },
  { header: 'HUẾ', id: 'hue' },
  { header: 'ĐÀ NẴNG', id: 'da-nang' },
  { header: 'THÀNH PHỐ HỒ CHÍ MINH', id: 'tp-ho-chi-minh' },
  { header: 'CẦN THƠ', id: 'can-tho' },
];

function parse() {
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const bank = {};
  for (const p of PROVINCE_MAP) bank[p.id] = [];

  let currentProvId = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check if this line is NOT a question or option or answer
    const isQuestionOrOption = /^(Câu\s+\d+|[ABCD]\.\s+|Đáp án)/i.test(line);

    if (!isQuestionOrOption) {
      // Check for province header
      const upper = line.toUpperCase().replace(/[-–—]/g, ' ').replace(/\s+/g, ' ');
      for (const p of PROVINCE_MAP) {
        if (upper.includes(p.header)) {
          currentProvId = p.id;
          break;
        }
      }
      continue;
    }

    // Now if it is a question
    const qMatch = line.match(/^Câu\s+\d+\.\s*(.+)$/i);
    if (qMatch && currentProvId) {
      const qText = qMatch[1].trim();
      let optA = '', optB = '', optC = '', optD = '';
      let correct = 'A';

      // Look ahead up to 10 lines for A, B, C, D and Đáp án
      let j = i + 1;
      while (j < lines.length && !lines[j].match(/^Câu\s+\d+\./i)) {
        const cur = lines[j];
        if (/^A\.\s*/i.test(cur)) optA = cur.replace(/^A\.\s*/i, '').trim();
        else if (/^B\.\s*/i.test(cur)) optB = cur.replace(/^B\.\s*/i, '').trim();
        else if (/^C\.\s*/i.test(cur)) optC = cur.replace(/^C\.\s*/i, '').trim();
        else if (/^D\.\s*/i.test(cur)) optD = cur.replace(/^D\.\s*/i, '').trim();
        else if (/^Đáp án đúng:\s*([ABCD])/i.test(cur)) {
          const m = cur.match(/^Đáp án đúng:\s*([ABCD])/i);
          correct = m[1].toUpperCase();
          i = j;
          break;
        } else {
          // If a new province header is hit, stop
          let isHeader = false;
          const u = cur.toUpperCase();
          for (const p of PROVINCE_MAP) {
            if (u.includes(p.header) && !/^(Câu|[ABCD]\.|Đáp án)/i.test(cur)) {
              isHeader = true;
              break;
            }
          }
          if (isHeader) break;
        }
        j++;
      }

      if (optA && optB && optC && optD) {
        bank[currentProvId].push({
          q: qText,
          options: [optA, optB, optC, optD],
          correct
        });
      }
    }
  }

  // Verification
  console.log('--- KẾT QUẢ PARSE ---');
  let total = 0;
  let allExact20 = true;
  for (const p of PROVINCE_MAP) {
    const count = bank[p.id]?.length || 0;
    if (count !== 20) allExact20 = false;
    console.log(`${p.header} (${p.id}): ${count} câu`);
    total += count;
  }
  console.log(`TỔNG CỘNG: ${total} câu hỏi / 680 câu. Tất cả đều đúng 20 câu: ${allExact20}`);

  if (allExact20) {
    let tsContent = `// Ngân hàng 680 câu hỏi trắc nghiệm A B C D cho toàn bộ 34 tỉnh thành Việt Nam (mỗi tỉnh 20 câu)\n\n`;
    tsContent += `export interface TriviaQuestion {\n  q: string;\n  options: [string, string, string, string];\n  correct: 'A' | 'B' | 'C' | 'D';\n}\n\n`;
    tsContent += `export const TRIVIA_BANK: Record<string, TriviaQuestion[]> = {\n`;

    for (const p of PROVINCE_MAP) {
      tsContent += `  '${p.id}': [\n`;
      for (const item of bank[p.id]) {
        const qEsc = JSON.stringify(item.q);
        const optEsc = JSON.stringify(item.options);
        tsContent += `    { q: ${qEsc}, options: ${optEsc}, correct: '${item.correct}' },\n`;
      }
      tsContent += `  ],\n\n`;
    }

    tsContent += `};\n\n`;
    tsContent += `export function getQuestionsForProvince(pid: string, provName: string): TriviaQuestion[] {\n`;
    tsContent += `  if (TRIVIA_BANK[pid] && TRIVIA_BANK[pid].length > 0) return TRIVIA_BANK[pid];\n`;
    tsContent += `  return [\n`;
    tsContent += `    { q: \`Tỉnh \${provName} thuộc vùng đất tươi đẹp của Việt Nam, bạn hãy bình luận đáp án đúng:\`, options: ['Tự hào Việt Nam', 'Việt Nam gấm hoa', 'Đất nước ta ơi', 'Cả 3 đều đúng'], correct: 'D' },\n`;
    tsContent += `  ];\n`;
    tsContent += `}\n`;

    fs.writeFileSync(path.join(__dirname, 'src', 'game', 'triviaBank.ts'), tsContent, 'utf8');
    console.log('ĐÃ GHI THÀNH CÔNG src/game/triviaBank.ts VỚI 680 CÂU HỎI CHUẨN XÁC!');
  }
}

parse();
