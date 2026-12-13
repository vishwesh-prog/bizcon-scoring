import { useEffect, useState } from 'react';
export default function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  return <p className="load" role="status">{slow ? 'Still trying to reach the server. Check your internet connection, then reload this page.' : 'Loading…'}</p>;
}
