import { useState } from 'react'
import { useLive } from '@/lib/hooks'

interface Props {
  value: number | null
  onChange: (id: number | null) => void
  allowNone?: boolean
}

export function SubjectPicker({ value, onChange, allowNone }: Props) {
  const [subjects] = useLive(() => window.api.listSubjects(), [], [])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  const add = async (): Promise<void> => {
    if (name.trim()) {
      const s = await window.api.createSubject(name.trim())
      onChange(s.id)
    }
    setAdding(false)
    setName('')
  }

  if (adding)
    return (
      <span className="row gap-s">
        <input autoFocus value={name} placeholder="New subject" onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); if (e.key === 'Escape') setAdding(false) }} />
        <button className="btn small primary" onClick={add}>Add</button>
      </span>
    )

  return (
    <select className="subject-select" value={value ?? ''} onChange={(e) => {
      if (e.target.value === '__new') setAdding(true)
      else onChange(e.target.value ? Number(e.target.value) : null)
    }}>
      {allowNone && <option value="">No subject yet</option>}
      {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      <option value="__new">+ New subject…</option>
    </select>
  )
}
