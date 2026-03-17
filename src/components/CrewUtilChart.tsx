// src/components/CrewUtilChart.tsx – Pure SVG crew utilisation step-curve
//
// Renders a professional histogram / step-curve of daily crew usage.
// No external chart dependencies.

import { useMemo } from 'react';
import type { CurvePoint } from '../engine/utilization';

export interface CrewUtilChartProps {
  curve: CurvePoint[];
  limit?: number;           // capacity line (red)
  title?: string;
  width?: number;
  height?: number;
  accentColor?: string;     // fill color for the area
}

// ── Layout constants ──────────────────────────────────────────────────────────

const MARGIN = { top: 24, right: 24, bottom: 32, left: 48 };

export function CrewUtilChart({
  curve,
  limit,
  title,
  width: outerW = 960,
  height: outerH = 200,
  accentColor = '#6366f1',
}: CrewUtilChartProps) {
  const plotW = outerW - MARGIN.left - MARGIN.right;
  const plotH = outerH - MARGIN.top - MARGIN.bottom;

  // ── Derived data ────────────────────────────────────────────────────────────

  const { yMax, xMin, xMax, yTicks, xTicks, stepPath, areaPath } = useMemo(() => {
    if (curve.length === 0) {
      return { yMax: 1, xMin: 0, xMax: 1, yTicks: [0, 1], xTicks: [] as number[], stepPath: '', areaPath: '' };
    }

    const xMin = curve[0].day;
    const xMax = curve[curve.length - 1].day;
    const span = Math.max(xMax - xMin, 1);

    // Y range: at least 1 above peak, include limit
    let peak = 0;
    for (const p of curve) { if (p.crews > peak) peak = p.crews; }
    if (limit !== undefined && limit > peak) peak = limit;
    const yMax = Math.max(peak + 1, 2);

    // Y ticks — integer only, reasonable count
    const yStep = yMax <= 6 ? 1 : yMax <= 15 ? 2 : yMax <= 30 ? 5 : Math.ceil(yMax / 6);
    const yTicks: number[] = [];
    for (let v = 0; v <= yMax; v += yStep) yTicks.push(v);
    if (yTicks[yTicks.length - 1] !== yMax) yTicks.push(yMax);

    // X ticks — adaptive
    const xTickTarget = Math.min(Math.floor(plotW / 50), span);
    const xStep = Math.max(1, Math.ceil(span / xTickTarget));
    const xTicks: number[] = [];
    for (let d = xMin; d <= xMax; d += xStep) xTicks.push(d);

    // Scaling helpers
    const sx = (day: number) => ((day - xMin) / span) * plotW;
    const sy = (crews: number) => plotH - (crews / yMax) * plotH;

    // Build step-curve path (horizontal segments between days)
    let stepD = '';
    let areaD = '';
    const baseline = sy(0);

    for (let i = 0; i < curve.length; i++) {
      const x0 = sx(curve[i].day);
      const x1 = i < curve.length - 1 ? sx(curve[i + 1].day) : sx(curve[i].day + 1);
      const y  = sy(curve[i].crews);

      if (i === 0) {
        stepD += `M${x0},${y}`;
        areaD += `M${x0},${baseline}L${x0},${y}`;
      } else {
        // Vertical step up/down to new level
        stepD += `L${x0},${y}`;
        areaD += `L${x0},${y}`;
      }
      // Horizontal to next day boundary
      stepD += `L${x1},${y}`;
      areaD += `L${x1},${y}`;
    }

    // Close area
    const lastX = curve.length > 1
      ? sx(curve[curve.length - 1].day + 1)
      : sx(curve[0].day + 1);
    areaD += `L${lastX},${baseline}Z`;

    return { yMax, xMin, xMax, yTicks, xTicks, stepPath: stepD, areaPath: areaD };
  }, [curve, limit, plotW, plotH]);

  // Scale helpers (must match the ones in useMemo)
  const span = Math.max(xMax - xMin, 1);
  const sx = (day: number) => ((day - xMin) / span) * plotW;
  const sy = (crews: number) => plotH - (crews / yMax) * plotH;

  // ── Render ──────────────────────────────────────────────────────────────────

  if (curve.length === 0) {
    return (
      <div style={S.emptyWrap}>
        <span style={S.emptyText}>No crew data for selected filters.</span>
      </div>
    );
  }

  return (
    <div style={S.wrap}>
      {/* Header row */}
      <div style={S.header}>
        {title && <span style={S.title}>{title}</span>}
      </div>

      <svg
        width="100%"
        height={outerH}
        viewBox={`0 0 ${outerW} ${outerH}`}
        preserveAspectRatio="xMinYMid meet"
        style={{ display: 'block', maxWidth: outerW }}
      >
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {/* ── Grid lines ── */}
          {yTicks.map(v => (
            <line
              key={`gy${v}`}
              x1={0} y1={sy(v)} x2={plotW} y2={sy(v)}
              stroke="var(--c-gray-200, #e5e7eb)"
              strokeWidth={v === 0 ? 1.2 : 0.6}
              strokeDasharray={v === 0 ? 'none' : '3,3'}
            />
          ))}
          {xTicks.map(d => (
            <line
              key={`gx${d}`}
              x1={sx(d)} y1={0} x2={sx(d)} y2={plotH}
              stroke="var(--c-gray-100, #f3f4f6)"
              strokeWidth={0.5}
            />
          ))}

          {/* ── Capacity limit line ── */}
          {limit !== undefined && limit > 0 && (
            <>
              <line
                x1={0} y1={sy(limit)} x2={plotW} y2={sy(limit)}
                stroke="#ef4444"
                strokeWidth={1.5}
                strokeDasharray="6,4"
              />
              <text
                x={plotW - 2}
                y={sy(limit) - 5}
                textAnchor="end"
                fill="#ef4444"
                fontSize={10}
                fontWeight={700}
                fontFamily="var(--font-sans, system-ui)"
              >
                Max {limit}
              </text>
            </>
          )}

          {/* ── Area fill ── */}
          <path
            d={areaPath}
            fill={accentColor}
            opacity={0.12}
          />

          {/* ── Step curve stroke ── */}
          <path
            d={stepPath}
            fill="none"
            stroke={accentColor}
            strokeWidth={1.8}
            strokeLinejoin="miter"
          />

          {/* ── Overload highlight: red fill where crews > limit ── */}
          {limit !== undefined && limit > 0 && (() => {
            // Build clip path for overload regions
            const overloadSegments: string[] = [];
            for (let i = 0; i < curve.length; i++) {
              if (curve[i].crews <= limit) continue;
              const x0 = sx(curve[i].day);
              const x1 = i < curve.length - 1 ? sx(curve[i + 1].day) : sx(curve[i].day + 1);
              const yTop = sy(curve[i].crews);
              const yLim = sy(limit);
              overloadSegments.push(
                `M${x0},${yLim}L${x0},${yTop}L${x1},${yTop}L${x1},${yLim}Z`
              );
            }
            if (overloadSegments.length === 0) return null;
            return (
              <path
                d={overloadSegments.join('')}
                fill="#ef4444"
                opacity={0.18}
              />
            );
          })()}

          {/* ── Y axis labels ── */}
          {yTicks.map(v => (
            <text
              key={`yl${v}`}
              x={-8}
              y={sy(v) + 3.5}
              textAnchor="end"
              fill="var(--c-gray-500, #6b7280)"
              fontSize={10}
              fontFamily="var(--font-mono, monospace)"
            >
              {v}
            </text>
          ))}

          {/* ── X axis labels ── */}
          {xTicks.map(d => (
            <text
              key={`xl${d}`}
              x={sx(d)}
              y={plotH + 16}
              textAnchor="middle"
              fill="var(--c-gray-500, #6b7280)"
              fontSize={10}
              fontFamily="var(--font-mono, monospace)"
            >
              D{d}
            </text>
          ))}

          {/* ── Axis label ── */}
          <text
            x={-8}
            y={-10}
            textAnchor="start"
            fill="var(--c-gray-400, #9ca3af)"
            fontSize={9}
            fontWeight={600}
            fontFamily="var(--font-sans, system-ui)"
            textDecoration="none"
          >
            CREWS
          </text>
          <text
            x={plotW}
            y={plotH + 28}
            textAnchor="end"
            fill="var(--c-gray-400, #9ca3af)"
            fontSize={9}
            fontWeight={600}
            fontFamily="var(--font-sans, system-ui)"
          >
            DAY
          </text>
        </g>
      </svg>
    </div>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────────────

const S: Record<string, React.CSSProperties> = {
  wrap: {
    background: 'var(--c-white, #fff)',
    border: '1px solid var(--c-gray-200, #e5e7eb)',
    borderRadius: 'var(--radius-lg, 8px)',
    padding: '12px 16px 8px',
    marginBottom: 16,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  title: {
    fontSize: 'var(--text-sm, 13px)',
    fontWeight: 600,
    color: 'var(--c-gray-700, #374151)',
    letterSpacing: '0.01em',
  },
  emptyWrap: {
    background: 'var(--c-gray-50, #f9fafb)',
    border: '1px solid var(--c-gray-200, #e5e7eb)',
    borderRadius: 'var(--radius-lg, 8px)',
    padding: '24px 16px',
    marginBottom: 16,
    textAlign: 'center' as const,
  },
  emptyText: {
    fontSize: 'var(--text-sm, 13px)',
    color: 'var(--c-gray-400, #9ca3af)',
  },
};

export default CrewUtilChart;
