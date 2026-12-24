import React, { useEffect, useState } from 'react';

export const OpeningBookSplash: React.FC = () => {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 1200);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="bsj-intro-overlay pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-[#1E130D] px-6 text-center"
    >
      <span className="font-serif text-2xl font-semibold tracking-tight text-[#FAF6EE] sm:text-3xl">
        Biblioteca San José - Buscador académico
      </span>
    </div>
  );
};
