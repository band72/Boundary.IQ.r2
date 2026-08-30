# Boundary.IQ Client Plugins & Access Control ("CAN")

This directory provides decoupled UI controls, authorization capabilities, and plugin extensions for the React client.

---

## 🧩 Usage in React Components

### 1. Hook-based checks (`useCapability`)
```jsx
import { useCapability } from '../plugins';

export function ExportToolbar() {
  const { can, hasRole } = useCapability();

  return (
    <div className="toolbar">
      {can('export:basic_csv') && <button>Export CSV</button>}
      {can('export:dxf') && <button>Export DXF (AutoCAD)</button>}
      {hasRole('admin') && <button>Admin Config</button>}
    </div>
  );
}
```

### 2. Declarative Component-based checks (`<Can>`)
```jsx
import { Can } from '../plugins';

export function AdvancedPlatViewer() {
  return (
    <Can I="plat:lookup" fallback={<UpgradeBanner plan="pro" />}>
      <PlatLookupMap />
    </Can>
  );
}
```
