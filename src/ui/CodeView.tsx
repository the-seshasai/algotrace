import { useEffect, useRef } from 'react';

interface Props {
  code: string;
  line: number | null;
}

export function CodeView({ code, line }: Props) {
  const lines = code.split('\n');
  const current = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [line]);
  return (
    <div className="code" role="region" aria-label="Your code">
      {lines.map((text, idx) => {
        const n = idx + 1;
        const active = n === line;
        return (
          <div key={n} ref={active ? current : undefined} className={active ? 'code-line active' : 'code-line'}>
            <span className="ln">{n}</span>
            <span className="src">{text || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
