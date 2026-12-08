import type { ReactElement, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../styles/marketing-theme.css'
import styles from './MarketingShell.module.css'

const MARKETING_SITE = import.meta.env.VITE_MARKETING_ORIGIN?.trim() || 'https://zuggernaut.com'

export type MarketingShellProps = {
  children: ReactNode
  wide?: boolean
  progressStep?: number
  progressTotal?: number
  progressLabel?: string
  heroBackground?: boolean
}

export function MarketingShell({
  children,
  wide,
  progressStep,
  progressTotal,
  progressLabel,
  heroBackground,
}: MarketingShellProps): ReactElement {
  const progressPct =
    progressStep && progressTotal && progressTotal > 0
      ? Math.round((progressStep / progressTotal) * 100)
      : 0

  const inner = (
    <>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <a className={styles.wordmark} href={MARKETING_SITE}>
            <img src="/logo.svg" width={20} height={20} alt="" />
            Zuggernaut
          </a>
          <nav aria-label="Account">
            <Link className={styles.navLink} to="/login">
              Log in
            </Link>
          </nav>
        </div>
        {progressStep && progressTotal ? (
          <div className={styles.progress}>
            <p className={styles.progressLabel}>
              {progressLabel ?? `Step ${progressStep} of ${progressTotal}`}
            </p>
            <div className={styles.progressBar} aria-hidden="true">
              <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        ) : null}
      </header>
      <main className={`${styles.main} ${wide ? styles.mainWide : ''}`}>{children}</main>
    </>
  )

  return (
    <div className={`marketing-theme ${styles.shell}`}>
      {heroBackground ? <div className={styles.heroBg}>{inner}</div> : inner}
    </div>
  )
}