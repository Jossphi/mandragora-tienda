import { useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { primaryButton } from '../../components/ui/formStyles';

// Shows children only to admins. The real protection is in the database
// (RLS): a non-admin can't read hidden products or write anything even
// if they reach these screens.
export default function AdminGuard({ onNavigate, next = 'admin', children }) {
  const { user, profile, loading } = useAuth();
  const isAdmin = profile?.roles?.name === 'admin';

  useEffect(() => {
    if (!loading && !user) onNavigate(`login?next=${next}`, { replace: true });
  }, [loading, user, onNavigate, next]);

  if (loading || (user && !profile)) {
    return <main style={{ padding: '100px 20px', textAlign: 'center', color: '#8a7280' }}>Cargando...</main>;
  }
  if (!user) return null;
  if (!isAdmin) {
    return (
      <main style={{ padding: '100px 20px', textAlign: 'center' }}>
        <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 40, margin: '0 0 12px' }}>Acceso restringido</h1>
        <p style={{ color: '#5a4450', fontSize: 14, marginBottom: 26 }}>Esta sección es solo para administradoras de Mandrágora.</p>
        <button style={primaryButton()} onClick={() => onNavigate('home')}>IR A LA TIENDA</button>
      </main>
    );
  }
  return children;
}
