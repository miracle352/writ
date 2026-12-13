import { useEffect, useRef } from "react";
import KeeperPulse from "./components/KeeperPulse";
import { useAccount } from "./useAccount";
import { WritDoc } from "./components/WritDoc";
import { Clauses, Developers, Lifecycle, Live, Uses } from "./components/Sections";
import { REPO_URL } from "./lib/deployment";
import { Wordmark } from "./components/Wordmark";
import { useReducedMotion, useScrollProgress } from "./lib/motion";

function HeroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      if (reduce.matches) v.pause();
      else {
        v.playbackRate = 0.6;
        v.play().catch(() => {});
      }
    };
    apply();
    reduce.addEventListener("change", apply);
    return () => reduce.removeEventListener("change", apply);
  }, []);
  return (
    <video
      ref={ref}
      className="hero-video"
      src="/media/pen.mp4"
      poster="/media/pen.jpg"
      muted
      loop
      playsInline
      autoPlay
      aria-hidden
    />
  );
}

export default function App() {
  const { load, refresh } = useAccount();
  const reduce = useReducedMotion();
  const heroRef = useRef<HTMLElement>(null);
  // As the hero scrolls away the footage sinks and darkens while the writ
  // lifts off it: the document leaves the desk.
  useScrollProgress(
    heroRef,
    "exit",
    (p) => heroRef.current?.style.setProperty("--hero-p", p.toFixed(4)),
    !reduce,
  );
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="hero" ref={heroRef}>
        <HeroVideo />
        <div className="hero-shade" aria-hidden />
        <nav className="nav" aria-label="Main">
          <a className="nav-mark" href="/">
            Writ
          </a>
          <div className="nav-links">
            <a href="#how">How it works</a>
            <a href="#live">Live on preprod</a>
            <a href="#developers">Developers</a>
            <a href="/pay">Take payments</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a className="nav-cta" href="/app">
              Open the app
            </a>
          </div>
        </nav>

        <div className="hero-stage">
          <div className="hero-body">
            <div className="hero-copy">
              <h1>Give someone a budget, not your keys.</h1>
              <p>
                Writ adds spending permissions to a Cardano smart wallet. You decide who can spend, how
                much, how often, to whom and until when. The chain enforces it.
              </p>
              <div className="actions">
                <a className="btn btn-light" href="/app">
                  Open the app
                </a>
                <a className="btn btn-ghost" href="#how">
                  See how a grant works
                </a>
              </div>
            </div>
            <WritDoc load={load} onRetry={refresh} />
          </div>
        </div>

        <Wordmark className="wordmark" />
      </header>

      <main id="main">
        <div className="keeper-strip">
          <KeeperPulse />
        </div>
        <Clauses />
        <Lifecycle />
        <Live load={load} onRefresh={refresh} />
        <Uses />
        <Developers />
      </main>

      <footer className="footer">
        <div className="wrap footer-inner">
          <p>
            Writ is an entry to the Cardano DevX Hackathon, built by Miracle on contracts-library. It
            runs on preprod and has not been audited, so use test ADA only.
          </p>
          <ul>
            <li>
              <a className="chip" href="/app">Open the app</a>
            </li>
            <li>
              <a className="chip" href={REPO_URL} target="_blank" rel="noreferrer">
                GitHub
              </a>
            </li>
            <li>
              <a className="chip" href={`${REPO_URL}/blob/main/spec/writ.md`} target="_blank" rel="noreferrer">
                Spec
              </a>
            </li>
            <li>
              <a className="chip" href="https://www.pexels.com/video/elegant-fountain-pen-writing-close-up-32023790/" target="_blank" rel="noreferrer">
                Video by ed br on Pexels
              </a>
            </li>
          </ul>
        </div>
        <Wordmark className="wordmark footer-mark" />
      </footer>
    </>
  );
}
