---
name: thiet-ke-hinh
description: Thiết kế poster, banner, ảnh bài đăng, logo, thiệp và video ngắn bằng HTML, CSS, SVG rồi đổi ra PNG, PDF, MP4 bằng công cụ make_file. Dùng khi sản phẩm là hình ảnh hoặc video.
---

# Thiết kế hình ảnh và video

## Kích thước

| Dùng cho | px |
|---|---|
| Bài vuông | 1080 x 1080 |
| Bài dọc Facebook, Instagram | 1080 x 1350 |
| Story, Reels, TikTok | 1080 x 1920 |
| Ảnh bìa Facebook | 1640 x 624 |
| Banner web, thumbnail YouTube | 1920 x 600, 1280 x 720 |
| Poster in A3, A4 | HTML với `@page { size: A4; margin: 0 }`, xuất PDF |

## Quy trình

1. Viết ra: người xem là ai, thấy trong bao lâu, điều duy nhất họ phải nhớ.
2. Chọn hướng rồi mới vẽ. Lấy chất liệu từ chính chủ đề (tiệm bánh: giấy gói, vệt bột, dấu mộc; phòng gym: băng dính, bảng tính tạ), không lấy từ khuôn có sẵn.
3. Chọn 1 phông tiêu đề có cá tính và 1 phông chữ thường, đều phải có tiếng Việt. Dùng được Google Fonts qua `<link>`: Be Vietnam Pro, Lexend, Bricolage Grotesque, Playfair Display, Lora, Baloo 2, Dela Gothic One, Pattaya, Charm, Anton, Oswald.
4. Màu: một màu chủ đạo, một màu nhấn dùng ít, nền và chữ đủ tương phản (chữ thường 4.5:1).
5. Viết file trong `nguon/`, gọi `make_file` với `width`, `height`, mở ảnh ra nhìn, sửa. Lặp tới khi hết lỗi.

## Dựng bằng HTML

```html
<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lexend:wght@400;800&display=swap">
<style>
  * { box-sizing: border-box } html, body { margin: 0 }
  body { width: 1080px; height: 1080px; overflow: hidden; position: relative; font-family: Lexend, 'Segoe UI', sans-serif }
</style>
```

- Kích thước cố định bằng px, đúng khung sẽ xuất. Lề an toàn ít nhất 6% mỗi cạnh; story chừa 250 px trên và dưới cho nút của ứng dụng.
- Chữ nhỏ nhất trên ảnh 1080: 28 px. Tiêu đề 90 tới 220 px.
- Chỉ ra được phông Google; ảnh và mọi thứ khác phải là file trong dự án.
- Tránh kiểu làm sẵn: nền chuyển màu tím xanh, các thẻ bo góc giống nhau, biểu tượng cảm xúc thay cho hình, chữ căn giữa hết cả trang.

## Logo

Viết `.svg` có `viewBox`, chỉ dùng hình khối và đường path; chữ trong logo thì ghi rõ phông dự phòng. Nộp: SVG, PNG nền trong suốt (`transparent: true`) 1024 px, một bản một màu. Thử ở cỡ 32 px xem còn nhận ra không. Cho 2 hoặc 3 hướng khác nhau thật sự, nói hướng nào nên chọn và vì sao. Nhắc chủ kiểm tra trùng nhãn hiệu trước khi dùng.

## Video ngắn (MP4, tối đa 60 giây, không tiếng)

Trang HTML chuyển động, gọi `make_file` với output `.mp4`, `seconds`, `fps` 30. Công ty quay từng khung một nên không bị giật. Có hai cách, dùng chung được:

- CSS: `animation: vao .6s 1.2s cubic-bezier(.2,.8,.2,1) both`. Thời điểm bắt đầu đặt bằng delay tính từ giây 0. Luôn dùng `both`. Cảnh ra thì thêm một animation nữa.
- JavaScript: định nghĩa `window.seek = (t) => { ... }` vẽ đúng trạng thái ở giây `t`. Không dùng setTimeout, requestAnimationFrame hay Date vì khung hình không quay theo giờ thật.

Dàn cảnh: 0 tới 2 giây giữ mắt người xem, mỗi cảnh 2 tới 4 giây, cảnh cuối giữ 2 giây có tên và lời mời. Chữ đứng yên đủ lâu để đọc hai lần. Chuyển động có gia tốc, không quá hai thứ động cùng lúc. Xem cả bốn ảnh khung hình; muốn soi giây khác thì xuất PNG từ cùng trang với `seconds`. Nhạc: chủ tự thêm khi đăng.

## Bản quyền

Không vẽ lại nhân vật, logo, tác phẩm của người khác, kể cả đổi màu hay đổi dáng. Không làm giấy tờ, biên lai, trang web giả danh nơi khác.
