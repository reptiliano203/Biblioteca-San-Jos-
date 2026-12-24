import React, { useEffect, useState } from 'react';

export const OpeningBookSplash: React.FC = () => {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 1850);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="bsj-intro-overlay pointer-events-none fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#1E130D]"
    >
      {/* Subtle warm reading-lamp glow */}
      <div className="bsj-intro-glow pointer-events-none absolute h-72 w-72 rounded-full bg-[#B48A3E]/18 blur-3xl" />

      {/* 3D Opening Hardcover Book */}
      <div className="bsj-book-stage relative">
        <div className="bsj-book relative h-[108px] w-[156px]">
          {/* Back right cover + base pages */}
          <div className="bsj-book-base-right">
            <div className="bsj-page-lines">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>

          {/* Back left cover (revealed as book opens) */}
          <div className="bsj-book-base-left">
            <div className="bsj-page-lines">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>

          {/* Spine */}
          <div className="bsj-book-spine" />

          {/* Turning parchment pages (staggered) */}
          <div className="bsj-book-page bsj-page-3">
            <div className="bsj-page-lines">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
          <div className="bsj-book-page bsj-page-2">
            <div className="bsj-page-lines">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
          <div className="bsj-book-page bsj-page-1">
            <div className="bsj-page-lines">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>

          {/* Front burgundy leather cover swinging open */}
          <div className="bsj-book-cover">
            <div className="bsj-cover-frame">
              <span className="bsj-cover-mark">Δ</span>
            </div>
          </div>
        </div>
      </div>

      {/* Brand Wordmark */}
      <div className="relative mt-7 flex flex-col items-center">
        <span className="bsj-intro-wordmark font-serif text-2xl font-semibold tracking-tight text-[#FAF6EE] sm:text-3xl">
          Biblioteca San José
        </span>
        <span className="bsj-intro-rule mt-2.5 h-px w-32 bg-[#D4AF6A]" />
        <span className="bsj-intro-credit mt-2 font-sans text-[11px] tracking-[0.18em] text-[#C9BAA6]">
          by Δ
        </span>
      </div>
    </div>
  );
};
