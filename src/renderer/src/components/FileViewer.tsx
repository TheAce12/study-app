import { useEffect, useState } from 'react'
import type { StudyFile } from '@shared/types'
import { Icon } from './Icon'

/**
 * The file itself: Chromium's built-in PDF viewer for PDFs (zoom, pages, search, print), an <img> for images.
 * `page` opens the PDF at that page; `compact` hides the thumbnail pane (for the narrow pane in a card).
 */
export function FileView({ file, page, compact }: { file: StudyFile; page?: number | null; compact?: boolean }) {
  const url = window.api.fileUrl(file.stored_path)
  const params = [page ? `page=${page}` : '', compact ? 'navpanes=0' : '', 'view=FitH'].filter(Boolean).join('&')
  const src = `${url}#${params}`
  // The viewer reads #page only while loading, and ignores it if the frame has no layout yet (seen in the
  // packaged app: it stayed on page 1). So the frame mounts empty and gets the PDF once it has a size.
  const [frameSrc, setFrameSrc] = useState('about:blank')
  useEffect(() => {
    setFrameSrc('about:blank')
    const t = setTimeout(() => setFrameSrc(src), 150)
    return () => clearTimeout(t)
  }, [src])
  if (file.mime === 'application/pdf') return <iframe className="file-view-frame" src={frameSrc} title={file.doc_title ?? file.original_name} />
  if (file.mime === 'text/plain') return <TextView url={url} />
  return (
    <div className="file-view-image">
      <img src={url} alt={file.original_name} />
    </div>
  )
}

/** A lecture transcript (plain text). */
function TextView({ url }: { url: string }) {
  const [text, setText] = useState('')
  useEffect(() => { fetch(url).then((r) => r.text()).then(setText).catch(() => setText('(could not read the transcript)')) }, [url])
  return <pre className="file-view-text">{text}</pre>
}

/** Full-window viewer opened from the session's file list. */
export function FileViewer({ file, onClose }: { file: StudyFile; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal viewer">
        <div className="modal-head">
          <span className="kind exercise">{file.mime === 'application/pdf' ? 'PDF' : file.mime === 'text/plain' ? 'Transcript' : 'Image'}</span>
          <h3 className="viewer-title" title={file.original_name}>{file.doc_title ?? file.original_name}</h3>
          <div className="grow" />
          <button className="btn small ghost" onClick={() => window.api.openPath(file.stored_path)}>Open in default app</button>
          <button className="btn icon-btn" onClick={onClose} title="Close (Esc)"><Icon name="close" size={16} /></button>
        </div>
        <div className="viewer-body"><FileView file={file} /></div>
      </div>
    </div>
  )
}
