/** The Tarazu logo: rests level, then the beam dips right, left, and settles. Pure CSS (theme.css). */
export default function Logo({ size = 54 }: { size?: number }) {
  return (
    <span className="tz-logo" style={{ width: size, height: size }} aria-hidden="true">
      <i><i className="tz-beam"><i className="tz-bar" /></i><i className="tz-stand" /><i className="tz-beam"><i className="tz-pan tz-pan-l" /><i className="tz-pan tz-pan-r" /></i></i>
    </span>
  );
}
