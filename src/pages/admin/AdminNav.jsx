const TABS = [
  { page: 'admin', label: 'Productos' },
  { page: 'admin/orders', label: 'Pedidos' },
  { page: 'admin/profits', label: 'Ganancias' },
];

// Tabs shown at the top of every admin screen.
export default function AdminNav({ active, onNavigate, badge = {} }) {
  return (
    <nav className="admin-nav" aria-label="Panel de administración">
      <span className="admin-nav__title">PANEL</span>
      {TABS.map((t) => (
        <a
          key={t.page}
          href={t.page === 'admin' ? '/admin' : t.page === 'admin/orders' ? '/admin/pedidos' : '/admin/ganancias'}
          onClick={(e) => { e.preventDefault(); onNavigate(t.page); }}
          className={`admin-nav__tab${active === t.page ? ' is-active' : ''}`}
        >
          {t.label}
          {badge[t.page] ? <span className="admin-nav__badge">{badge[t.page]}</span> : null}
        </a>
      ))}
    </nav>
  );
}
