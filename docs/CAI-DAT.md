# Cài đặt nâng cao

Phần cài đặt nhanh nằm ở [README](../README.md#cài-đặt). Trang này dành cho lúc bạn muốn chỉnh kỹ hơn: nhân viên được sửa thư mục nào, chạy lệnh nào, dùng từ điện thoại, thêm team.

**Mục lục:** [Hồ sơ dự án](#hồ-sơ-dự-án) · [Kiểm tra môi trường](#kiểm-tra-môi-trường) · [Đặt trong dự án hay đặt riêng](#đặt-trong-dự-án-hay-đặt-riêng) · [Cài thêm](#cài-thêm) · [Biến môi trường](#biến-môi-trường) · [Lỗi thường gặp](#lỗi-thường-gặp) · [Báo cáo mỗi lần push](#báo-cáo-mỗi-lần-push)

## Hồ sơ dự án

Mỗi dự án có một file hồ sơ: dự án chính ở `local/project.md`, dự án thêm sau ở `local/projects/<id>/project.md`.

> **⚠ Chỗ khó.** Đây là bước quan trọng nhất và dễ làm sai nhất, vì hồ sơ này quyết định **nhân viên được sửa thư mục nào** và **được chạy lệnh nào**. Bản nháp do `init` tạo thường chỉ đoán đúng công nghệ, còn `folders` và `conventions` thì bỏ trống.

Ví dụ hồ sơ đã điền cho một dự án Next.js + Supabase (ví dụ đầy đủ, có chú thích từng mục, từ một dự án thật: [docs/vi-du/project.web96photobooth.md](vi-du/project.web96photobooth.md)):

```yaml
---
name: shop-online
stack: [Next.js, TypeScript, Supabase]
folders:                          # mỗi team chỉ sửa được trong các thư mục này
  backend:  [src/server, supabase]
  frontend: [src/app, src/components, "!src/app/api"]   # "!" = trừ ra
  quality:  [test]
  devops:   [.github, Dockerfile]
  design:   [docs/design]
  security: [docs/security]
  report:   [reports]
commands:                         # lệnh chuẩn của dự án
  install: npm install
  test: npm test
  lint: npm run lint
  build: npm run build
allowed_commands: [git status, git diff, npm test, npm run lint, npm run build]
conventions: |
  Dùng TypeScript chặt. Component đặt trong src/components, mỗi file một component.
  Mọi API trả về { data, error }.
---
```

Điều cần nắm:

- `folders`: khóa là **id của team** (tên thư mục trong `teams/`: backend, frontend, quality, devops, design, security, report). Khớp theo tiền tố đường dẫn; mục bắt đầu bằng `!` là loại trừ (`[src/app, "!src/app/api"]`, nhớ ngoặc kép).
  - Team viết code (backend, frontend, quality, devops) để `[]` thì **không bị giới hạn thư mục** (vẫn bị nhốt trong worktree và vẫn không đụng được `.env`, `.git`).
  - Team chỉ ghi tài liệu (design, security, report, khai `requires_folders: true` trong `team.md`) để `[]` thì **không ghi được file nào**: phải khai thư mục thì team mới làm được việc.
  - `doctor` cảnh báo khóa không khớp team nào, khóa cũ `reports` (tự hiểu là `report`), và team để rỗng.
- `allowed_commands`: **chưa khai thì nhân viên không chạy được lệnh nào, kể cả test.** Chỉ liệt kê lệnh an toàn; mỗi mục `X` thành hai quy tắc của Claude Code là `Bash(X)` và `Bash(X *)`, nên khớp cả lệnh đó và lệnh đó kèm đối số (`npm test` khớp `npm test -- --watch=false`). `npm install` mặc định không nằm trong danh sách. Có thể dùng `*` trong mục (ví dụ `node tests/*` để chạy một test riêng) theo cú pháp quy tắc của Claude Code; mẫu `node tests/*` đã được thử với agent thật và khớp đúng.
- `known_failures` (không bắt buộc): danh sách lỗi/test **đỏ sẵn từ trước** để agent không tốn lượt sửa lỗi không phải của mình; được đưa vào lời giao việc. Không cần tự viết: đứng ở nhánh gốc chạy `npm run baseline -- --project <thư mục dự án>` (thêm `--timeout <giây>`, mặc định 300) rồi dán khối in ra vào hồ sơ.
- Dự án Next.js: **đừng cho `build` vào `allowed_commands`**. `node_modules` trong worktree là junction nên Next.js build không chạy được ở đó (typecheck và test vẫn chạy); `init` đã tự bỏ `build` cho dự án Next.js.
- `worktree_links` (mặc định `[node_modules]`): thư mục của dự án được **nối** vào mỗi worktree. Trong đó nhân viên chỉ **đọc** được (tài liệu của thư viện, mã nguồn gói); sửa bị hook chặn vì đích thật nằm trong dự án.
- `worktree_copies` (không bắt buộc, ví dụ `[AGENTS.md]`): file hoặc thư mục bị gitignore mà nhân viên cần đọc. Worktree được tạo từ commit nên không có file gitignore; mục này **chép** chúng vào, không commit. Không chép `.env*`.
- `role_skills` (không bắt buộc): thêm skill cho **một vai trò** mà không phải sao cả team vào `local/teams/`, ví dụ `role_skills: { qa: [ponytail] }`. Skill được cộng thêm vào danh sách của file vai trò. Xem vai trò nào nạp gì: `npm run skills -- roles`.
- `conventions`: quy ước code của dự án, được đưa vào lời nhắc của mọi nhân viên. Viết càng đúng thì kết quả càng ít phải sửa.

**Nhờ AI điền giúp.** Mở Claude Code ở thư mục dự án (không phải `.my-company/`) và dán:

```text
Hãy đọc codebase của dự án này (cấu trúc thư mục, package.json, các file cấu hình,
CI nếu có, vài file code tiêu biểu), rồi hoàn thiện file local/project.md.

Cụ thể:
1. Điền `stack` đúng với công nghệ thực tế.
2. Điền `folders` cho từng team (backend, frontend, quality, devops, design, security, report)
   bằng các thư mục THẬT có trong dự án. Team viết code không có thư mục phù hợp thì để [];
   design, security, report phải có thư mục (để [] thì chúng không ghi được gì).
3. Điền `commands` và `allowed_commands` bằng các lệnh test, lint, build, typecheck
   có thật trong dự án (xem package.json hoặc Makefile). Chỉ thêm lệnh chỉ đọc hoặc
   an toàn, KHÔNG thêm lệnh deploy, push, xóa file, hay lệnh ghi vào cơ sở dữ liệu thật.
4. Viết `conventions` ngắn gọn (5 đến 10 dòng) từ quy ước thực tế bạn thấy trong code:
   cách đặt tên, cấu trúc thư mục, cách xử lý lỗi, cách viết test.
Giữ nguyên định dạng của file (khối --- ở đầu). Sau khi sửa, giải thích từng quyết định.
```

## Kiểm tra môi trường

```bash
npm run doctor
```

Mọi dòng phải ở mức `OK`. Nếu có `LỖI` hoặc `CHÚ Ý`:

| Dòng báo | Cách xử lý |
|---|---|
| `Không chạy được "claude"` | Cài Claude Code, mở lại cửa sổ lệnh để PATH cập nhật. Cài ở chỗ lạ thì thêm vào PATH |
| `Claude Code chưa đăng nhập` / `không phải tài khoản claude.ai` | Chạy `claude`, đăng nhập bằng tài khoản claude.ai (không dùng khóa API) |
| `Không tìm thấy lệnh "node" trong PATH` | Cài lại Node.js và bật tùy chọn thêm vào PATH |
| `Dự án chưa sẵn sàng` | Thư mục dự án chưa là git repo hoặc chưa có commit |
| `Hồ sơ dự án chưa khai lệnh nào được phép` | Mở hồ sơ dự án, điền `allowed_commands` |
| `Skill bị đổi hoặc thiếu` | Dòng chi tiết nêu file nào thiếu/bị sửa/thừa. Đừng sửa file trong `skills/library/`; `git checkout skills skills.lock` để khôi phục |
| `Gốc dự án đang là gốc ổ đĩa` / `không giống một dự án` | Công cụ không nằm trong dự án: bấm **Thêm thư mục** trên giao diện, hoặc chạy kèm `--project <thư mục>` |
| `Khóa trong folders không khớp team nào` | Sửa tên khóa cho đúng id team (xem [Hồ sơ dự án](#hồ-sơ-dự-án)) |
| `... skill khai cho vai trò nhưng sẽ không được nạp` | Chạy `npm run skills -- roles` để xem lý do |

## Đặt trong dự án hay đặt riêng

Cách gọn nhất là để My Company ở **một thư mục riêng** (ví dụ `D:\my-company`) rồi thêm dự án trên giao diện. Cũng có thể đặt ngay trong dự án:

```bash
cd <thư mục dự án>
git clone https://github.com/tuan2304/my-comany.git .my-company
cd .my-company
npm install
npm run init
```

`npm run init` ẩn thư mục `.my-company/` khỏi git của dự án (qua `.git/info/exclude`) và tạo bản nháp hồ sơ, tự đoán công nghệ và lệnh test từ `package.json`. Không chọn dự án trên giao diện thì gốc dự án là thư mục cha của `.my-company/`; muốn chỉ rõ thì ghi `root: <thư mục dự án>` ở đầu `local/project.md`, hoặc dùng `--project`, hoặc biến `COMPANY_PROJECT_ROOT`.

> **Đặt my-company ở đâu.** Công cụ nằm *bên trong* dự án thì `tsc`, `eslint` hay bộ chạy test của dự án đó có thể quét luôn code của công cụ bằng cấu hình của dự án, và báo hàng trăm lỗi giả (alias `@/` trỏ sai gốc, `data/runs/` có file `.ts` ví dụ của skill, khác `allowImportingTsExtensions`...). Code của công cụ không sai: chạy `tsc` trong chính thư mục công cụ thì sạch.
> - Tên **`.my-company`** (có dấu chấm đầu, như hướng dẫn trên) an toàn với `tsc` vì `**` không vào thư mục ẩn. Với `eslint` và test runner thì tùy cấu hình, hãy chạy thử.
> - Tên **không có dấu chấm** (ví dụ `my-company`) thì tsconfig có `"include": ["**/*.ts"]` sẽ quét nhầm. Thêm `"my-company"` vào `exclude` của tsconfig đó, hoặc đặt công cụ ở thư mục **ngang hàng** với dự án (`D:\my-company` + `--project D:\du-an`).
> - `npm run init` và `npm run doctor` tự soát các tsconfig/eslint/test config ở thư mục cha và nói rõ dòng cần thêm. Công cụ chỉ đọc, **không bao giờ sửa** file của dự án bạn.
> - Kiểm tra tay, từ thư mục dự án: `npx tsc --noEmit | grep -c "^my-company/"` phải ra `0`.

Chi tiết: [Đặt my-company ở đâu](HUONG-DAN-CHI-TIET.md#đặt-my-company-ở-đâu).

## Cài thêm

### Duyệt việc từ điện thoại (Tailscale + PIN)

> **⚠ Chỗ khó.** Có nhiều mảnh ghép (Tailscale, MagicDNS, HTTPS, hai cổng riêng, PIN) và sai một mảnh là không vào được. Có thể mở lộ máy bạn ra Internet nếu làm sai (đặc biệt `tailscale funnel`).

Tóm tắt: máy chủ mở **hai cổng**, cổng chính 4310 chỉ cho máy này, cổng từ xa 4311 luôn đòi PIN, và Tailscale **phải trỏ vào cổng từ xa**.

```bash
npm run pin -- set                                   # đặt PIN (ít nhất 6 ký tự, nên 8 chữ số)
COMPANY_PUBLIC_HOST=ten-may.tailnet-xxxx.ts.net npm run start
tailscale serve --bg 4311                            # KHÔNG dùng tailscale funnel
```

(PowerShell: `$env:COMPANY_PUBLIC_HOST='ten-may.tailnet-xxxx.ts.net'; npm run start`.) Rồi mở `https://ten-may.tailnet-xxxx.ts.net` trên điện thoại. Hướng dẫn đầy đủ từng bước, giới hạn khóa PIN và thông báo đẩy: [Dùng từ xa bằng điện thoại](HUONG-DAN-CHI-TIET.md#dùng-từ-xa-bằng-điện-thoại-tailscale--pin).

**Nhờ AI giúp:**

```text
Hãy đọc README.md và docs/HUONG-DAN-CHI-TIET.md trong .my-company/, đặc biệt mục
"Dùng từ xa bằng điện thoại", cùng server/index.mjs, server/auth.mjs, server/config.mjs.
Sau đó hướng dẫn tôi từng bước bật truy cập từ xa bằng Tailscale trên máy Windows này.
Kiểm tra giúp tôi từng bước bằng `npm run doctor` và `tailscale status`, và nhắc tôi
tuyệt đối không dùng `tailscale funnel`.
```

### Gửi link trang web để tham khảo

Dán link vào phần mô tả việc (tối đa 4 link). Công ty tự mở trang bằng trình duyệt riêng, chụp bản máy tính và điện thoại, lấy màu, phông chữ, nội dung, rồi đưa cho Giám đốc, Trưởng nhóm và người làm xem. Nhân viên không tự lên mạng: chỉ link do chính bạn dán mới được mở. Trang bắt đăng nhập (Facebook, trang quản trị...) thì không xem được, và Tin nhắn sẽ báo cho bạn biết.

### Nhân viên tự mở và bấm thử trang của dự án

Dự án dùng Next.js, Vite hoặc có `index.html` thì có sẵn, không cần cài gì: nhân viên, Trưởng nhóm duyệt bài và Giám đốc kiểm tra có công cụ `view_page`. Máy chủ chạy bản xem thử trong `<dự án>-worktrees/_xem-thu` (chỉ máy này vào được, tự tắt khi xong việc) và điều khiển trình duyệt ẩn, không đụng tới chuột, bàn phím hay trình duyệt của bạn. Bản xem thử không có file `.env`, nên phần cần cơ sở dữ liệu thật có thể báo lỗi. Dự án kiểu khác thì khai `preview.command` như mục dưới; muốn tắt hẳn thì ghi `preview: false` trong `local/project.md`.

### Chụp ảnh giao diện cho cuộc thi skill

Chỉ cần khi dùng tính năng [Thi đấu skill](HUONG-DAN-CHI-TIET.md#thi-đấu-skill-so-sánh-hai-bộ-skill). Thêm vào `local/project.md` cách chạy bản xem thử (`{port}` được thay bằng một cổng trống):

```yaml
preview:
  command: npm run dev -- --port {port}
  url: http://localhost:{port}
  pages: [/, /login]
  wait_seconds: 90
```

Cần Edge hoặc Chrome trên máy (đặt `COMPANY_BROWSER` nếu cài ở chỗ lạ). **Nhờ AI giúp:** *"Đọc package.json và cấu hình của dự án rồi viết mục `preview` cho `local/project.md`: lệnh nào chạy dev server theo cổng `{port}`, và 1 đến 3 trang tiêu biểu để chụp."*

### Thêm team, đổi nhân viên, đổi model

Mỗi team là một thư mục trong `teams/`. Sửa `team.md` (thành viên, giới hạn) và file vai trò (model, công cụ, skill, chỉ dẫn). Muốn đổi cho riêng dự án này mà không đụng bản gốc, đặt bản ghi đè vào `local/teams/` (thay **cả** team cùng id, không tự cập nhật khi bản gốc đổi). Chỉ cần thêm skill cho một vai trò thì dùng `role_skills` trong hồ sơ dự án ([Hồ sơ dự án](#hồ-sơ-dự-án)). **Nhờ AI giúp:** *"Đọc thư mục teams/ và server/teams.mjs trong .my-company/, rồi tạo một team mới tên X gồm các vai trò Y theo đúng định dạng hiện có."*

### Cài skill từ GitHub

```bash
npm run skills list
npm run skills -- roles      # vai trò nào nạp skill nào, bỏ skill nào và vì sao
npm run skills add <owner/repo/đường/dẫn> -- --yes
```

Skill được tải vào khu cách ly, **hãy tự đọc `SKILL.md` và mọi script ở đó trước khi duyệt**. Chi tiết: [Skill từ GitHub](HUONG-DAN-CHI-TIET.md#skill-từ-github).

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `OFFICE_PORT` | 4310 | Cổng giao diện |
| `COMPANY_PROJECT_ROOT` | thư mục cha của công cụ | Gốc dự án |
| `COMPANY_MAX_CONCURRENT` | 6 | Số agent chạy cùng lúc |
| `COMPANY_PUBLIC_HOST` | (tắt) | Tên máy Tailscale, bật cổng từ xa |
| `COMPANY_REMOTE_PORT` | 4311 | Cổng từ xa |
| `COMPANY_BROWSER` | tự tìm Edge/Chrome | Trình duyệt để chụp ảnh |
| `COMPANY_DATA_DIR`, `COMPANY_LOCAL_DIR`, `COMPANY_WORKTREES_DIR` | trong thư mục công cụ | Nơi lưu dữ liệu, cấu hình riêng, worktree |

## Lỗi thường gặp

| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| Nhân viên báo không chạy được lệnh | `allowed_commands` thiếu lệnh đó |
| Nhân viên không sửa được file | File nằm ngoài `folders` của team đó, hoặc là `.env`/`.git` |
| **Đưa vào dự án** bị từ chối | Thư mục dự án còn file sửa chưa commit: commit hoặc `git stash` rồi bấm lại |
| Cả công ty đứng yên, có bảng đếm ngược | Hết hạn mức của mọi AI đã liên kết; tự làm tiếp khi hạn mức hồi |
| Việc báo "Lỗi" | Mở việc đó, khối **Việc bị lỗi** nói rõ vì sao và cho chọn cách cứu |
| Điện thoại không vào được | Tailscale đang trỏ vào cổng chính thay vì cổng từ xa, hoặc chưa đặt PIN, hoặc dùng `http` thay vì `https` |

## Báo cáo mỗi lần push

Dùng `npm run push` thay cho `git push`. Sau khi push xong, Team Báo cáo (`teams/report/`, chạy qua `scripts/push-report.mjs`) ghi một file Markdown mô tả những gì vừa push vào `reports/<tên-dự-án>/<năm-tháng>/<việc-đã-làm>.md`, commit file đó rồi push thêm một lần. Mỗi lần push một file; tên file lấy từ tiêu đề việc đã làm. Tên dự án mặc định là tên thư mục của kho vừa push (chuẩn hóa: chữ thường, không dấu, nối gạch ngang); muốn đặt tên khác thì thêm `--project-name "Tên dự án"`, ví dụ `npm run push -- --project-name web96photobooth`.

- Team Báo cáo cũng có mặt trong văn phòng (Trưởng nhóm Thảo, người viết Mai) và nhận việc từ Giám đốc như các team khác: khai `report: [reports]` trong `local/project.md` để Mai được phép ghi vào thư mục `reports/`. Chỉ dẫn viết báo cáo nằm ở `teams/report/reporter.md`, dùng chung cho cả lệnh `npm run push`.
- Tóm tắt do Mai (Claude haiku) viết bằng tài khoản đã đăng nhập (không dùng API). Không gọi được Claude thì báo cáo vẫn được ghi, chỉ có phần dữ kiện lấy từ git. Thêm `--no-ai` để chủ động bỏ phần tóm tắt.
- Mọi tham số khác được chuyển cho `git push`, ví dụ `npm run push -- origin master`.
- Lần push chỉ chứa thư mục `reports/` không tạo báo cáo mới, nên không lặp vô hạn.
- Git không có hook "sau khi push", nên `git push` trần sẽ không tạo báo cáo. Viết bù cho một khoảng commit: `node scripts/push-report.mjs --range <từ>..<đến>`.
