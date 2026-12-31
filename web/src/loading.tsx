import type { CSSProperties, ReactNode } from 'react';

/** A grey shape in the place of something that is on its way. Sizes are CSS lengths. */
export const Bone = ({ w = '100%', h }: { w?: string; h?: string }) => <i className="bone" style={{ width: w, height: h }} />;

const list = <T,>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));

/** Blinking placeholders. They come up a moment late, so that an answer kept on this device does not make them flash. */
function Loading({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`loading ${className}`} role="status">
      <span className="hidden">{label}</span>
      <div className="blink" aria-hidden="true">{children}</div>
    </div>
  );
}

/** Run boxes that begin later from row to row, like the real ones. */
export const LoadingRuns = ({ driver }: { driver: boolean }) => (
  <Loading label="Loading runs" className={`loading-runs fill${driver ? ' personal' : ''}`}>
    <div className="axis"><Bone w="7rem" h=".8rem" /><span>{list(8, (i) => <Bone key={i} w="2.2rem" h=".7rem" />)}</span></div>
    {list(14, (i) => <div key={i} className="ghost" style={{ '--at': i } as CSSProperties} />)}
  </Loading>
);

export const LoadingShowUps = () => (
  <Loading label="Loading show-ups">
    <div className="boards">
      {list(3, (b) => <section key={b}><Bone w="8rem" h="1.1rem" />{list(7, (i) => <Row key={i} widths={[`${35 + ((i * 7 + b * 5) % 4) * 5}%`, '15%', '15%', '10%']} />)}</section>)}
    </div>
  </Loading>
);

export const LoadingRun = () => (
  <Loading label="Loading the run">
    <div className="facts">{list(8, (i) => <div key={i}><Bone w="4.5rem" h=".7rem" /><Bone w={i % 3 ? '5rem' : '8rem'} h=".9rem" /></div>)}</div>
    {list(8, (i) => <Row key={i} widths={['32%', i % 2 ? '20%' : '30%', '12%']} />)}
  </Loading>
);

export const LoadingAnalysis = () => (
  <Loading label="Loading the analysis">
    <div className="analysis">
      <Bone w="13rem" h="1.5rem" />
      <div className="charts">
        {list(4, (c) => (
          <div key={c} className="chart"><Bone w="9rem" h="1.1rem" /><Bone w="70%" h=".8rem" />
            <div className="ghost-columns">{list(6, (i) => <Bone key={i} h={`${70 + ((i * 3 + c) % 5) * 6}%`} />)}</div>
          </div>
        ))}
      </div>
    </div>
  </Loading>
);

export const LoadingMonth = () => (
  <Loading label="Loading your calendar"><div className="month">{list(35, (i) => <Bone key={i} h="5.25rem" />)}</div></Loading>
);

export const LoadingUpload = () => (
  <Loading label="Loading the upload page">
    <div className="upload"><Bone w="11rem" h="1.5rem" /><Bone h="3.5rem" /><Bone w="9rem" h="2.75rem" /><Bone w="13rem" h="1.1rem" />{list(6, (i) => <Row key={i} widths={['22%', '34%', '24%']} />)}</div>
  </Loading>
);

const Row = ({ widths }: { widths: string[] }) => <div className="ghost-row">{widths.map((w, i) => <Bone key={i} w={w} h=".8rem" />)}</div>;
