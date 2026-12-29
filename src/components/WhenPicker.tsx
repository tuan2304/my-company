'use client';

interface Props {
  /** "" = làm ngay, "HH:MM" = giờ hẹn. */
  value: string;
  onChange: (value: string) => void;
  now?: string;
}

export default function WhenPicker({ value, onChange, now = 'Làm ngay' }: Props) {
  return (
    <span className="when">
      <span className="tabs" role="group" aria-label="Khi nào làm">
        <button type="button" className={value ? 'tab' : 'tab active'} aria-pressed={!value} onClick={() => onChange('')}>{now}</button>
        <button type="button" className={value ? 'tab active' : 'tab'} aria-pressed={Boolean(value)} onClick={() => onChange(value || '23:00')}>Hẹn giờ</button>
      </span>
      {value && <input type="time" aria-label="Giờ chạy" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />}
    </span>
  );
}
