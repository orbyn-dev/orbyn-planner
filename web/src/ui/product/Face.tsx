export const shapes = {
  round: <circle cx="24" cy="24" r="17" />,
  soft: <rect x="8" y="8" width="32" height="32" rx="11" />,
  wide: <rect x="4" y="11" width="40" height="27" rx="13.5" />,
  drop: <path d="M24 5c3 6 16 12 16 22a16 15 0 0 1-32 0C8 17 21 11 24 5z" />,
};
export const colors = { ink: "var(--btn)", blue: "var(--c1)", green: "var(--c2)", violet: "var(--c3)", orange: "var(--c4)" };

interface Look {
  shape: keyof typeof shapes;
  color: keyof typeof colors;
  status: "Here" | "Needs you" | "Paused";
}

export function assistantLabel({ name, status }: Look & { name: string }) {
  return name + ", assistant" + (status === "Here" ? "" : ", " + status.toLowerCase());
}

export function Face({ shape, color, status }: Look) {
  return (
    <svg className="ap-face" aria-hidden="true" viewBox="0 0 48 48">
      <g fill={colors[color]}>{shapes[shape]}</g>
      <g fill="var(--main)">
        {status === "Paused" ? <path d="M16 25h5M27 25h5" stroke="var(--main)" strokeWidth="2" strokeLinecap="round" />
          : <><ellipse cx="18" cy="24" rx="2.3" ry="3.4" /><ellipse cx="30" cy="24" rx="2.3" ry="3.4" /></>}
      </g>
      {status === "Needs you" && <circle cx="39" cy="10" r="6" fill="var(--amber)" stroke="var(--main)" strokeWidth="2" />}
    </svg>
  );
}
