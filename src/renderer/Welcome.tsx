import { useState } from 'react';
import { ArrowUpRight, SquarePen } from 'lucide-react';

export function FirstCapture({ onCreate, onWrite }: { onCreate: () => void; onWrite: () => void }) {
  return (
    <div className="reader-welcome first-capture">
      <div className="welcome-copy">
        <h1>
          A second memory <em>for curious minds.</em>
        </h1>
        <p>Save what inspires you. Rediscover what you forgot. Yours, privately, on your Mac.</p>
        <button type="button" className="primary" onClick={onWrite}>
          <SquarePen size={17} /> Write your first note
        </button>
        <button type="button" className="text-button" onClick={onCreate}>
          Save a link or passage <ArrowUpRight size={14} />
        </button>
      </div>
      <Meadow />
    </div>
  );
}

export function ReaderWelcome({ empty }: { empty: boolean }) {
  return (
    <div className="reader-welcome">
      <div className="welcome-copy">
        {empty ? (
          <>
            <h1>
              Keep the lines <em>you love.</em>
            </h1>
            <p>Press ⌘⇧N to write a note or ⌘N to save a link.</p>
          </>
        ) : (
          <>
            <h1>
              Select <em>a capture</em>
            </h1>
            <p>Choose a note, passage or link to open it.</p>
          </>
        )}
      </div>
      <Meadow />
    </div>
  );
}

function Meadow() {
  const [flying, setFlying] = useState(false);
  return (
    <div className="meadow">
      <img
        src="./brand/meadow.webp"
        width="1080"
        height="608"
        alt="Melie reading among the daisies."
        draggable={false}
        onLoad={() => setFlying(true)}
      />
      <button
        type="button"
        aria-label="Make the paper moths fly"
        className={flying ? 'flight flying' : 'flight'}
        onClick={() => setFlying(true)}
        onPointerEnter={() => setFlying(true)}
        onAnimationEnd={(event) => {
          if (event.animationName === 'drift') setFlying(false);
        }}
      >
        <span className="moth" />
        <span className="moth" />
      </button>
    </div>
  );
}
