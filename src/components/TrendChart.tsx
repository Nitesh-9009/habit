type Point = { key: string; pct: number | null };

type Props = {
  points: Point[];
  startLabel: string;
  endLabel: string;
  ariaLabel: string;
};

const W = 320;
const H = 110;
const PAD_X = 6;
const PAD_Y = 10;

type Dot = { x: number; y: number };

/** Monotone cubic path so the line curves without overshooting 0–100%. */
function smooth(dots: Dot[]): string {
  if (dots.length < 2) return "";
  const dx: number[] = [];
  const slope: number[] = [];

  for (let i = 0; i < dots.length - 1; i++) {
    dx[i] = dots[i + 1].x - dots[i].x;
    slope[i] = (dots[i + 1].y - dots[i].y) / dx[i];
  }

  const tangent: number[] = [slope[0]];
  for (let i = 1; i < dots.length - 1; i++) {
    const before = slope[i - 1];
    const after = slope[i];
    tangent[i] =
      before * after <= 0
        ? 0
        : (3 * (dx[i - 1] + dx[i])) /
          ((2 * dx[i] + dx[i - 1]) / before + (dx[i] + 2 * dx[i - 1]) / after);
  }
  tangent[dots.length - 1] = slope[slope.length - 1];

  let path = `M${dots[0].x.toFixed(1)} ${dots[0].y.toFixed(1)}`;
  for (let i = 0; i < dots.length - 1; i++) {
    const c1x = dots[i].x + dx[i] / 3;
    const c1y = dots[i].y + (tangent[i] * dx[i]) / 3;
    const c2x = dots[i + 1].x - dx[i] / 3;
    const c2y = dots[i + 1].y - (tangent[i + 1] * dx[i]) / 3;
    path += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${dots[i + 1].x.toFixed(1)} ${dots[i + 1].y.toFixed(1)}`;
  }
  return path;
}

/** A dependency-free daily score chart with soft curves and gaps for unrated days. */
export function TrendChart({ points, startLabel, endLabel, ariaLabel }: Props) {
  const count = points.length;
  const x = (index: number) =>
    PAD_X + (count <= 1 ? (W - PAD_X * 2) / 2 : (index / (count - 1)) * (W - PAD_X * 2));
  const y = (pct: number) => H - PAD_Y - (pct / 100) * (H - PAD_Y * 2);

  const rated = points.filter(
    (point): point is Point & { pct: number } => point.pct !== null,
  );
  const average = rated.length
    ? Math.round(rated.reduce((total, point) => total + point.pct, 0) / rated.length)
    : null;

  const runs: Dot[][] = [];
  let run: Dot[] = [];

  points.forEach((point, index) => {
    if (point.pct === null) {
      if (run.length) runs.push(run);
      run = [];
      return;
    }
    run.push({ x: x(index), y: y(point.pct) });
  });
  if (run.length) runs.push(run);

  const latestRun = runs[runs.length - 1];
  const last: Dot | null = latestRun ? latestRun[latestRun.length - 1] : null;

  const areaOf = (dots: Dot[]) => {
    if (dots.length < 2) return "";
    const base = H - PAD_Y;
    return `${smooth(dots)} L${dots[dots.length - 1].x.toFixed(1)} ${base} L${dots[0].x.toFixed(1)} ${base} Z`;
  };

  return (
    <div className="trend-wrap">
      {runs.length === 0 ? (
        <p className="empty">No scores in this range yet.</p>
      ) : (
        <svg className="trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
          <defs>
            <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>

          <line
            className="trend-base"
            x1={PAD_X}
            x2={W - PAD_X}
            y1={H - PAD_Y}
            y2={H - PAD_Y}
          />

          {average !== null ? (
            <line
              className="trend-avg"
              x1={PAD_X}
              x2={W - PAD_X}
              y1={y(average)}
              y2={y(average)}
            />
          ) : null}

          {runs.map((dots, index) =>
            dots.length > 1 ? (
              <path key={`area-${index}`} className="trend-area" d={areaOf(dots)} />
            ) : null,
          )}

          {runs.map((dots, index) =>
            dots.length === 1 ? (
              <circle
                key={`point-${index}`}
                className="trend-dot"
                cx={dots[0].x}
                cy={dots[0].y}
                r={2.6}
              />
            ) : (
              <path key={`line-${index}`} className="trend-line" d={smooth(dots)} />
            ),
          )}

          {last ? (
            <>
              <circle className="trend-halo" cx={last.x} cy={last.y} r={6} />
              <circle className="trend-dot" cx={last.x} cy={last.y} r={2.8} />
            </>
          ) : null}
        </svg>
      )}

      <div className="axis">
        <span>{startLabel}</span>
        {average !== null ? <span className="axis-avg">{average}% avg</span> : <span />}
        <span>{endLabel}</span>
      </div>
    </div>
  );
}
