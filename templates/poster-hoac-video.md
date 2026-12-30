---
name: Thiết kế poster, ảnh, video ngắn
description: Ra ảnh PNG, file in PDF hoặc video MP4.
kind: job
team: media
fields:
  - { key: noi_dung, label: Thiết kế gì và chữ trên đó, multiline: true, placeholder: "Ví dụ: Poster khai trương ngày 12/1, giảm 20%, địa chỉ 96 Nguyễn Trãi" }
  - { key: kich_thuoc, label: Dùng ở đâu, placeholder: "Ví dụ: bài Facebook vuông, in A3, video TikTok 15 giây" }
  - { key: phong_cach, label: Kiểu bạn thích, required: false, placeholder: "Ví dụ: ấm áp, màu nâu kem, chữ to" }
title: "Thiết kế: {{noi_dung}}"
acceptance: |
  - Đúng kích thước, chữ đúng chính tả và đọc được trên điện thoại.
  - Có file dùng được ngay.
---
Thiết kế theo yêu cầu sau.

## Nội dung và chữ
{{noi_dung}}

## Dùng ở đâu, kích thước
{{kich_thuoc}}

## Phong cách
{{phong_cach}}
