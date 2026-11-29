'use client';

import { useEffect, useRef } from 'react';

const METRIC_WAVE_COLORS = {
  blue: '59, 130, 246',
  indigo: '99, 102, 241',
  orange: '249, 115, 22',
  emerald: '16, 185, 129',
  amber: '245, 158, 11',
  rose: '244, 63, 94',
  slate: '100, 116, 139',
};

export type MetricWaveTone = keyof typeof METRIC_WAVE_COLORS;

/**
 * The decorative wave at the right of a dashboard MetricCard. It only says "something"
 * versus "nothing" (a flat line at zero); the card's figure is the live data.
 */
export function MetricWave({ tone, value }: Readonly<{ tone: MetricWaveTone; value: number | null | undefined }>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const color = METRIC_WAVE_COLORS[tone];
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    context.moveTo(2, 61);
    if (value === 0) {
      context.lineTo(190, 61);
    } else {
      context.bezierCurveTo(23, 58, 35, 38, 55, 38);
      context.bezierCurveTo(70, 38, 83, 54, 97, 48);
      context.bezierCurveTo(118, 39, 130, 13, 151, 15);
      context.bezierCurveTo(164, 16, 177, 26, 190, 29);
    }
    context.strokeStyle = `rgb(${color})`;
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.stroke();

    context.lineTo(190, 76);
    context.lineTo(2, 76);
    context.closePath();
    const shade = context.createLinearGradient(0, value === 0 ? 61 : 12, 0, 76);
    shade.addColorStop(0, `rgb(${color})`);
    shade.addColorStop(1, `rgba(${color}, 0)`);
    context.fillStyle = shade;
    context.globalAlpha = 0.24;
    context.fill();
    context.globalAlpha = 1;
  }, [tone, value]);

  if (value === null || value === undefined) return null;

  return <canvas ref={canvasRef} aria-hidden="true" width={192} height={80} className="ml-auto hidden h-10 w-[min(7cqw,6rem)] shrink-0 @[68rem]:block" />;
}
