/** Nói rõ cách chọn model khi giao việc: không ai dùng model cố định. */
export default function LevelHint() {
  return (
    <p className="level-hint">
      Model chọn theo độ khó, tự đánh giá ở từng bước: việc đơn giản dùng <strong>Haiku</strong>, bình thường dùng <strong>Sonnet</strong>, khó dùng <strong>Opus</strong>. Riêng chia việc và duyệt bài thấp nhất là Sonnet.
    </p>
  );
}
