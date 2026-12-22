import { useEffect, useRef } from 'react';

interface Props {
  code: string;
  line: number | null;
  heat?: Map<number, number>; // line -> 1..5
}

export function CodeView({ code, line, heat }: Props) {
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
          <div
            key={n}
            ref={active ? current : undefined}
            className={`code-line${active ? ' active' : ''}${heat?.has(n) ? ` heat-${heat.get(n)}` : ''}`}
          >
            <span className="ln">{n}</span>
            <span className="src">{text || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
