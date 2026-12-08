# Store Context

This folder is reserved for domain-scoped React contexts that provide store-like
state slices to subtrees of the app without going through App.tsx prop drilling.

## When to use
- A module or sub-tree needs shared state that is NOT global shell state (routing, auth, sidebar).
- The state is bounded to a feature and has no value being in App.tsx.

## Existing global store
All global ERP state (documents, customers, sales, etc.) lives in `App.tsx` and is
distributed via `ShellContext` (shell / navigation) or direct props to module pages.

## Pattern
```tsx
// src/contexts/store/SomeFeatureContext.tsx
import { createContext, useContext, useState } from 'react'

type SomeFeatureCtx = { value: string; setValue: (v: string) => void }
const Ctx = createContext<SomeFeatureCtx | null>(null)

export function SomeFeatureProvider({ children }: { children: React.ReactNode }) {
  const [value, setValue] = useState('')
  return <Ctx.Provider value={{ value, setValue }}>{children}</Ctx.Provider>
}

export function useSomeFeature() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useSomeFeature must be inside SomeFeatureProvider')
  return ctx
}
```
