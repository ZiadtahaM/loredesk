export interface TurningPagesProps {
  size?: number;
  mode?: "loop" | "once";
  tile?: "ink" | "indigo";
  label?: string;
  class?: string;
}

export function TurningPages({
  size = 32,
  mode = "loop",
  tile = "ink",
  label,
  class: cls,
}: TurningPagesProps) {
  const isIndigo = tile === "indigo";
  const tileFill = isIndigo ? "#5B5BD6" : "#16161D";
  const ghostStroke = isIndigo ? "#FFFFFF" : "#A9A8FF";
  const svgClass = [
    "ld-turning-pages",
    mode === "once" ? "ld-turning-once" : "ld-turning-loop",
    isIndigo ? "ld-turning-indigo" : "",
    cls ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      <rect class="ld-turning-tile" width="48" height="48" rx="12" fill={tileFill} />
      <g class="ld-turning-ghost ld-turning-ghost-1">
        <path
          class="ld-turning-ghost-path"
          d="M19.0 35.0 Q30 34 38 24"
          fill="none"
          stroke={ghostStroke}
          stroke-opacity="0.45"
          stroke-width="2.4"
          stroke-linecap="round"
        />
      </g>
      <g class="ld-turning-ghost ld-turning-ghost-2">
        <path
          class="ld-turning-ghost-path"
          d="M19.0 35.0 Q29.5 31.5 38 20"
          fill="none"
          stroke={ghostStroke}
          stroke-opacity="0.65"
          stroke-width="2.4"
          stroke-linecap="round"
        />
      </g>
      <g class="ld-turning-ghost ld-turning-ghost-3">
        <path
          class="ld-turning-ghost-path"
          d="M19.0 35.0 Q29 29 37.5 16"
          fill="none"
          stroke={ghostStroke}
          stroke-opacity="0.85"
          stroke-width="2.5"
          stroke-linecap="round"
        />
      </g>
      <g class="ld-turning-ghost ld-turning-ghost-1">
        <path
          class="ld-turning-ghost-path"
          d="M19.0 35.0 Q14.5 29.5 11.5 23.5"
          fill="none"
          stroke={ghostStroke}
          stroke-opacity="0.7"
          stroke-width="2.4"
          stroke-linecap="round"
        />
      </g>
      <path
        class="ld-turning-front"
        d="M19.0 35.0 Q12.5 31 10 25.5"
        fill="none"
        stroke="#FFFFFF"
        stroke-width="3.6"
        stroke-linecap="round"
      />
      <path
        class="ld-turning-front"
        d="M19.0 35.0 Q28 26.5 36.5 12.5"
        fill="none"
        stroke="#FFFFFF"
        stroke-width="3.6"
        stroke-linecap="round"
      />
    </>
  );

  if (label) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        width={size}
        height={size}
        class={svgClass}
        role="img"
        aria-label={label}
      >
        {content}
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={size}
      height={size}
      class={svgClass}
      aria-hidden="true"
    >
      {content}
    </svg>
  );
}
