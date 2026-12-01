import { useEffect, useRef, useState } from 'react'
import { CodeWorkspace } from '@/components/CodeWorkspace'

const TEMPLATE = `#include <iostream>
using namespace std;

int main() {
    int n;
    cin >> n;
    cout << n * 2 << "\\n";
    return 0;
}
`

/** A free C++ playground; the code is kept between visits. */
export function CodePage() {
  const [code, setCode] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    window.api.getSettings().then((s) => setCode(s.playground_code || TEMPLATE))
  }, [])

  const change = (c: string): void => {
    setCode(c)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => window.api.setSetting('playground_code', c), 500)
  }

  return (
    <div className="page">
      <div className="row">
        <h2>Code</h2>
        <div className="grow" />
        <span className="muted small">C++ playground · Ctrl+Enter runs · your code is saved</span>
      </div>
      {code !== null && <CodeWorkspace code={code} onCode={change} starter={TEMPLATE} height={460} />}
    </div>
  )
}
