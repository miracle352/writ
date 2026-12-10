// A wax seal drawn in code: an uneven rim, a pressed ring, and the script hash
// running around the edge.

const RIM = (() => {
  const pts: string[] = [];
  const n = 48;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 47 + Math.sin(i * 2.7) * 1.6 + Math.cos(i * 1.3) * 1.2;
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
})();

export function Seal({ hash }: { hash: string }) {
  const text = `sealed by script ${hash.slice(0, 8)}…${hash.slice(-8)} ·`;
  return (
    <svg className="seal" viewBox="0 0 100 100" role="img" aria-label={`Sealed by the Writ script ${hash}`}>
      <defs>
        <radialGradient id="wax" cx="38%" cy="32%" r="75%">
          <stop offset="0" stopColor="#B23A4A" />
          <stop offset="0.55" stopColor="#8A2232" />
          <stop offset="1" stopColor="#5A1220" />
        </radialGradient>
        <path id="ring" d="M50,50 m-33,0 a33,33 0 1,1 66,0 a33,33 0 1,1 -66,0" />
      </defs>
      <path d={RIM} fill="url(#wax)" />
      <circle cx="50" cy="50" r="39" fill="none" stroke="#5A1220" strokeWidth="1.4" opacity="0.7" />
      <circle cx="50" cy="50" r="39.8" fill="none" stroke="#C9566A" strokeWidth="0.5" opacity="0.5" />
      <text className="seal-ring">
        <textPath href="#ring">{text}</textPath>
      </text>
      <text x="50" y="62" textAnchor="middle" className="seal-w">
        W
      </text>
    </svg>
  );
}
