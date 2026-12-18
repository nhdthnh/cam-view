'use strict';
// Phát hành bản mới: node tools/release.js 1.7.1 "Ghi chú cho người dùng"
// Ghi số phiên bản vào lib/version.js, tạo commit và nhãn v1.7.1, đẩy lên GitHub. GitHub Actions dựng bộ cài và tạo Release;
// CamView đã cài sẽ thấy nút Cập nhật trong vòng 6 giờ, hoặc ngay khi mở lại.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const [v, ...words] = process.argv.slice(2), notes = words.join(' ').trim(), ROOT = path.join(__dirname, '..'), VF = path.join(ROOT, 'lib', 'version.js');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim(), stop = (t) => { console.error(t); process.exit(1); };
if (!/^\d+\.\d+\.\d+$/.test(v || '') || !notes) stop('Cách dùng: node tools/release.js 1.7.1 "Ghi chú cho người dùng"');
const now = require(VF), up = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
if (v !== now && !up(v, now)) stop(`Bản ${v} phải lớn hơn bản hiện tại ${now}`);
if (git('status', '--porcelain').split('\n').some((l) => l && !l.endsWith('lib/version.js'))) stop('Còn thay đổi chưa commit. Hãy commit trước khi phát hành.');
if (git('tag', '-l', 'v' + v)) stop(`Nhãn v${v} đã có`); if (git('ls-remote', '--tags', 'origin', 'v' + v)) stop(`Trên GitHub đã có nhãn v${v}`);
if (v !== now) { fs.writeFileSync(VF, fs.readFileSync(VF, 'utf8').replace(`'${now}'`, `'${v}'`)); git('add', VF); git('commit', '-m', `Phát hành ${v}`, '-m', notes); }
git('tag', '-a', 'v' + v, '-m', notes); git('push', 'origin', 'HEAD:main'); git('push', 'origin', 'v' + v);
console.log(`Đã đẩy v${v}. GitHub đang dựng bộ cài: https://github.com/nhdthnh/cam-view/actions`);
