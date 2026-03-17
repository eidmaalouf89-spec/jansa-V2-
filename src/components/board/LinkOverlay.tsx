// src/components/board/LinkOverlay.tsx – SVG relationship connectors on the Board
// Renders FS/SS/FF/SF links between activity bars. Highlights driving links
// and links connected to the selected activity.

import { useMemo } from 'react';
import type { Relationship, DepType } from '../../engine/types';

export interface BarRect {
  actId: string;
  x: number;       // left edge (px)
  w: number;       // width (px)
  y: number;       // vertical center (px)
  row: number;     // row index
}

interface Props {
  relationships: Relationship[];
  barRects: Map<string, BarRect>;
  selectedId: string | null;
  drivingPredsByActivity: Record<string, string[]>;
  drivingSuccsByActivity: Record<string, string[]>;
  pxPerDay: number;
  width: number;
  height: number;
  visible: boolean;
}

/** Compute attachment point for a link endpoint */
function attachPoint(
  bar: BarRect,
  side: 'start' | 'finish',
): { x: number; y: number } {
  return {
    x: side === 'start' ? bar.x : bar.x + bar.w,
    y: bar.y,
  };
}

/** Which side does the "from" attach to, and which side does "to" attach to? */
function attachSides(type: DepType): { fromSide: 'start' | 'finish'; toSide: 'start' | 'finish' } {
  switch (type) {
    case 'FS': return { fromSide: 'finish', toSide: 'start' };
    case 'SS': return { fromSide: 'start', toSide: 'start' };
    case 'FF': return { fromSide: 'finish', toSide: 'finish' };
    case 'SF': return { fromSide: 'start', toSide: 'finish' };
    default:   return { fromSide: 'finish', toSide: 'start' };
  }
}

/** Build an SVG path with a jog pattern for the connector */
function buildPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  fromSide: 'start' | 'finish',
  toSide: 'start' | 'finish',
): string {
  const jogX = 8; // horizontal jog offset
  const minVertGap = 4;

  // Simple case: direct horizontal approach
  if (Math.abs(from.y - to.y) < minVertGap) {
    // Same row — slight arc
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }

  // Step connector: go out → down/up → go in
  const outDir = fromSide === 'finish' ? 1 : -1;
  const inDir = toSide === 'start' ? -1 : 1;
  const outX = from.x + outDir * jogX;
  const inX = to.x + inDir * jogX;

  // If outX and inX don't overlap badly, use a clean step
  const midY = (from.y + to.y) / 2;

  if ((outDir > 0 && outX < inX) || (outDir < 0 && outX > inX)) {
    // Clean step pattern
    return `M ${from.x} ${from.y} L ${outX} ${from.y} L ${outX} ${midY} L ${inX} ${midY} L ${inX} ${to.y} L ${to.x} ${to.y}`;
  }

  // U-shaped: need to route around
  const routeY = from.y < to.y
    ? Math.min(from.y, to.y) - 12
    : Math.max(from.y, to.y) + 12;

  return `M ${from.x} ${from.y} L ${outX} ${from.y} L ${outX} ${routeY} L ${inX} ${routeY} L ${inX} ${to.y} L ${to.x} ${to.y}`;
}

export function LinkOverlay({
  relationships,
  barRects,
  selectedId,
  drivingPredsByActivity,
  drivingSuccsByActivity,
  width,
  height,
  visible,
}: Props) {
  const links = useMemo(() => {
    if (!visible) return [];

    const result: {
      rel: Relationship;
      path: string;
      isConnectedToSelected: boolean;
      isDriving: boolean;
    }[] = [];

    const selectedPreds = selectedId ? new Set(drivingPredsByActivity[selectedId] ?? []) : new Set<string>();
    const selectedSuccs = selectedId ? new Set(drivingSuccsByActivity[selectedId] ?? []) : new Set<string>();

    for (const rel of relationships) {
      const fromBar = barRects.get(rel.fromId);
      const toBar = barRects.get(rel.toId);
      if (!fromBar || !toBar) continue;

      const { fromSide, toSide } = attachSides(rel.type);
      const fromPt = attachPoint(fromBar, fromSide);
      const toPt = attachPoint(toBar, toSide);
      const path = buildPath(fromPt, toPt, fromSide, toSide);

      const isConnectedToSelected = selectedId
        ? (rel.fromId === selectedId || rel.toId === selectedId)
        : false;

      const isDriving = selectedPreds.has(rel.id) || selectedSuccs.has(rel.id);

      result.push({ rel, path, isConnectedToSelected, isDriving });
    }

    // Sort: non-selected first, then selected (so selected draws on top)
    result.sort((a, b) => {
      if (a.isConnectedToSelected !== b.isConnectedToSelected) {
        return a.isConnectedToSelected ? 1 : -1;
      }
      return 0;
    });

    return result;
  }, [relationships, barRects, selectedId, drivingPredsByActivity, drivingSuccsByActivity, visible]);

  if (!visible || links.length === 0) return null;

  return (
    <svg
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width,
        height,
        pointerEvents: 'none',
        overflow: 'visible',
      }}
    >
      <defs>
        <marker id="arrow-default" markerWidth="6" markerHeight="4" refX="5" refY="2" orient="auto">
          <path d="M0,0 L6,2 L0,4" fill="none" stroke="var(--c-gray-400)" strokeWidth="0.8" />
        </marker>
        <marker id="arrow-selected" markerWidth="6" markerHeight="4" refX="5" refY="2" orient="auto">
          <path d="M0,0 L6,2 L0,4" fill="none" stroke="#6366f1" strokeWidth="1" />
        </marker>
        <marker id="arrow-driving" markerWidth="7" markerHeight="5" refX="6" refY="2.5" orient="auto">
          <path d="M0,0 L7,2.5 L0,5" fill="#ef4444" stroke="none" />
        </marker>
        <marker id="arrow-handoff" markerWidth="6" markerHeight="4" refX="5" refY="2" orient="auto">
          <path d="M0,0 L6,2 L0,4" fill="none" stroke="#f59e0b" strokeWidth="1" />
        </marker>
      </defs>
      {links.map(({ rel, path, isConnectedToSelected, isDriving }) => {
        const isHandoff = rel.reason === 'HANDOFF';
        let stroke = 'var(--c-gray-300)';
        let strokeWidth = 1;
        let opacity = 0.45;
        let marker = 'url(#arrow-default)';
        let dashArray: string | undefined;

        if (isConnectedToSelected) {
          stroke = '#6366f1';
          strokeWidth = 1.5;
          opacity = 0.85;
          marker = 'url(#arrow-selected)';
        }

        if (isDriving && isConnectedToSelected) {
          stroke = '#ef4444';
          strokeWidth = 2;
          opacity = 1;
          marker = 'url(#arrow-driving)';
        }

        if (isHandoff) {
          stroke = isConnectedToSelected ? '#f59e0b' : '#fbbf24';
          dashArray = '4 2';
          marker = 'url(#arrow-handoff)';
          if (!isConnectedToSelected) opacity = 0.5;
        }

        // Dim non-selected links when something IS selected
        if (selectedId && !isConnectedToSelected) {
          opacity = 0.15;
        }

        return (
          <g key={rel.id} style={{ pointerEvents: 'auto' }}>
            <title>
              {rel.type}({rel.lagDays >= 0 ? '+' : ''}{rel.lagDays}d) • {rel.reason}
              {isDriving ? ' • DRIVING' : ''}
            </title>
            <path
              d={path}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              opacity={opacity}
              strokeDasharray={dashArray}
              markerEnd={marker}
            />
          </g>
        );
      })}
    </svg>
  );
}
