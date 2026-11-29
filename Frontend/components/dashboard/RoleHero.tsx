'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useId } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { buttonClass } from '@/components/ui/buttons';
import hero from './RoleHero.module.css';

export interface RoleHeroAction {
  href: string;
  label: string;
  icon: LucideIcon;
  /** The one action the workspace exists for. At most one per hero. */
  primary?: boolean;
}

/**
 * The banner at the top of every workspace dashboard: the CICC building and seal on the
 * right, the page's level-one heading and its quick actions on the left. Every role
 * opens on the same banner so moving between workspaces feels like one system; only the
 * eyebrow, greeting and actions change. `compact` trims the height for a dense dashboard.
 */
export function RoleHero({
  eyebrow,
  title,
  detail,
  actions = [],
  meta,
  compact = false,
}: Readonly<{
  eyebrow: string;
  title: string;
  detail?: string;
  actions?: RoleHeroAction[];
  meta?: ReactNode;
  compact?: boolean;
}>) {
  const id = useId();
  const wavePatternId = `role-hero-dots-${id}`;
  const separatorId = `role-hero-separator-${id}`;
  const innerSeparatorId = `role-hero-separator-inner-${id}`;
  const buildingClipId = `role-hero-photo-${id}`;

  return (
    <section className={`${hero.banner} ${compact ? hero.compact : ''}`} aria-label={eyebrow}>
      <svg className={hero.wave} viewBox="0 0 800 240" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id={wavePatternId} width="5" height="5" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="0.8" className={hero.dot} />
          </pattern>
        </defs>
        <path
          d="M0 240 C100 90 180 120 280 195 S440 10 550 75 S700 210 800 85 V240 Z"
          fill={`url(#${wavePatternId})`}
        />
      </svg>

      <div className={hero.artwork}>
        <svg className={hero.separator} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={separatorId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" className={hero.blueStop} />
              <stop offset="100%" className={hero.deepBlueStop} />
            </linearGradient>
            <linearGradient id={innerSeparatorId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" className={hero.navyStop} />
              <stop offset="100%" className={hero.blueStop} />
            </linearGradient>
            <clipPath id={buildingClipId} clipPathUnits="objectBoundingBox">
              <path d="M.315 0 C.155 0 .195 1 .035 1 H1 V0 Z" />
            </clipPath>
          </defs>
          <path d="M.28 0 C.12 0 .16 1 0 1 H1 V0 Z" fill={`url(#${separatorId})`} />
          <path d="M.296 0 C.136 0 .176 1 .016 1 H1 V0 Z" fill={`url(#${innerSeparatorId})`} />
        </svg>
        <div className={hero.building} style={{ clipPath: `url(#${buildingClipId})` }} aria-hidden="true">
          <Image
            src="/employee-dashboard-building-dict.webp"
            alt=""
            fill
            sizes="(max-width: 900px) 180px, 50vw"
            className={hero.buildingPhoto}
          />
          <div className={hero.buildingOverlay} />
        </div>
        <Image src="/logo.png" alt="CICC seal" width={225} height={225} className={hero.seal} />
      </div>

      <div className={hero.content}>
        <div className={hero.heading}>
          <PageHeader inverse eyebrow={eyebrow} title={title} detail={detail} />
        </div>
        {actions.length > 0 && (
          <nav aria-label="Quick actions" className={hero.actions}>
            {actions.map(({ href, label, icon: Icon, primary }) => (
              <Link
                key={href}
                href={href}
                className={`${buttonClass(primary ? undefined : { variant: 'secondary' })} ${hero.button} ${primary ? hero.primary : hero.secondary}`}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
        )}
        {meta && <div className={hero.meta}>{meta}</div>}
      </div>
    </section>
  );
}
