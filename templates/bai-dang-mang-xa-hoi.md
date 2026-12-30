---
name: Viết bài đăng mạng xã hội
description: Bài Facebook, TikTok hoặc Instagram, chép dán là đăng được.
kind: job
team: marketing
fields:
  - { key: noi_dung, label: Quảng bá điều gì, multiline: true, placeholder: "Ví dụ: Gói chụp Tết cho gia đình, 350.000 đồng, tới hết 10/2" }
  - { key: kenh, label: Đăng ở đâu, placeholder: "Ví dụ: Facebook và TikTok" }
  - { key: so_bai, label: Mấy bài, required: false, placeholder: "Ví dụ: 5 bài trong 2 tuần" }
title: "Bài đăng: {{noi_dung}}"
acceptance: |
  - Bài chép dán đăng được ngay, đúng thông tin tôi đưa, không bịa giá hay lời khách.
  - Nói rõ ảnh hoặc video nào cần đi kèm.
---
Viết nội dung quảng bá, nộp file Word; nhiều bài thì kèm lịch đăng Excel.

## Quảng bá điều gì
{{noi_dung}}

## Kênh
{{kenh}}

## Số bài
{{so_bai}}
