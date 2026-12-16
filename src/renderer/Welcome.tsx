import { useState } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';

export function FirstCapture({
  onCreate,
  onConnect,
}: {
  onCreate: () => void;
  onConnect: () => void;
}) {
  return (
    <div className="reader-welcome first-capture">
      <div className="welcome-copy">
        <h1>
          Keep the lines <em>you love.</em>
        </h1>
        <p>Save a passage from the web, add a thought, and find both on your Mac.</p>
        <button type="button" className="primary" onClick={onCreate}>
          <Plus size={17} /> Add your first capture
        </button>
        <button type="button" className="text-button" onClick={onConnect}>
          Set up browser capture <ArrowUpRight size={14} />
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
            <p>Press ⌘N to save a passage or a link.</p>
          </>
        ) : (
          <>
            <h1>
              Select <em>a capture</em>
            </h1>
            <p>Choose a passage or link to read it and edit your note.</p>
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
