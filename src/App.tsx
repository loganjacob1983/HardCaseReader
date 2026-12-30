import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Eraser,
  Undo2,
  Redo2,
  X,
  FileUp,
  Highlighter,
  ListMusic,
  Maximize2,
  Minimize2,
  PenLine,
  Trash2,
  Type,
} from 'lucide-react'
import './App.css'

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

type ReaderDocument = {
  id: string
  name: string
  file: File
  pages: number | null
}

type AnnotationTool = 'none' | 'text' | 'eraser' | 'pen' | 'highlighter'

type AnnotationPoint = {
  x: number
  y: number
}

type AnnotationStroke = {
  page: number
  tool: Exclude<AnnotationTool, 'none' | 'text'>
  color: string
  width: number
  points: AnnotationPoint[]
}

type TextPosition = AnnotationPoint & {
  page: number
  documentId: string
  pageWidth: number
  pageHeight: number
}

type Annotation = AnnotationStroke | (TextPosition & {
  tool: 'text'
  value: string
  font: string
  size: number
  color: string
})

type History = { strokes: Annotation[]; cursor: number }

function renderInk(key: string, strokes: Annotation[]) {
  const ink: React.ReactNode[] = []
  strokes.forEach((stroke, index) => {
    if (stroke.tool === 'text') {
      // Convert CSS pixels to page coordinates on each axis to preserve letter shapes.
      const { x, y, pageWidth, pageHeight, size, font, color, value } = stroke
      ink.push(
        <foreignObject key={index} width={(1 - x) * pageWidth} height={(1 - y) * pageHeight}
          transform={`translate(${x} ${y}) scale(${1 / pageWidth} ${1 / pageHeight})`}>
          <div className="annotation-text" style={{ fontFamily: font, fontSize: size, color }}>
            {value}
          </div>
        </foreignObject>,
      )
      return
    }
    const id = `erase-${key}-${index}`
    const line = (
      <polyline
        key={index}
        points={stroke.points.map(({ x, y }) => `${x},${y}`).join(' ')}
        fill="none"
        stroke={stroke.color}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={stroke.tool === 'highlighter' ? 0.4 : 1}
        strokeWidth={stroke.width}
      />
    )
    if (stroke.tool !== 'eraser') {
      ink.push(line)
      return
    }
    // Mask only earlier marks so new ink can cross erased areas.
    const previous = ink.splice(0)
    ink.push(
      <g key={id}>
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1">
          <rect width="1" height="1" fill="white" />
          {line}
        </mask>
        <g mask={`url(#${id})`}>{previous}</g>
      </g>,
    )
  })
  return ink
}

const PERFORMANCE_TOOLBAR_HIDE_DELAY_MS = 3000
const PEN_COLORS = ['#f8fafc', '#ef4444', '#22c55e', '#3b82f6', '#eab308', '#000000']
const HIGHLIGHTER_COLORS = ['#fde047', '#f97316', '#a3e635', '#38bdf8', '#f472b6']

function App() {
  const [documents, setDocuments] = useState<ReaderDocument[]>([])
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [twoPageMode, setTwoPageMode] = useState(false)
  const [performanceMode, setPerformanceMode] = useState(false)
  const [performanceToolbarVisible, setPerformanceToolbarVisible] = useState(true)
  const [annotationTool, setAnnotationTool] = useState<AnnotationTool>('none')
  const [textPosition, setTextPosition] = useState<TextPosition | null>(null)
  const [font, setFont] = useState('sans-serif')
  const [fontSize, setFontSize] = useState(20)
  const [textColor, setTextColor] = useState('#000000')
  const [penColor, setPenColor] = useState(PEN_COLORS[0])
  const [highlighterColor, setHighlighterColor] = useState(HIGHLIGHTER_COLORS[0])
  const [penWidth, setPenWidth] = useState(3)
  const [highlighterWidth, setHighlighterWidth] = useState(14)
  const [histories, setHistories] = useState<Record<string, History>>({})
  const [eraserWidth, setEraserWidth] = useState(20)
  const editing = annotationTool !== 'none'
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 })
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const readerSurfaceRef = useRef<HTMLElement | null>(null)
  const performanceToolbarTimeoutRef = useRef<number | null>(null)
  const activeStrokeRef = useRef<{ key: string; pointerId: number; stroke: AnnotationStroke } | null>(null)

  useEffect(() => {
    const surface = readerSurfaceRef.current
    if (!surface) {
      return
    }

    const updatePageHeight = () => {
      setSurfaceSize({
        width: surface.clientWidth,
        height: surface.clientHeight,
      })
    }

    updatePageHeight()

    const resizeObserver = new ResizeObserver(updatePageHeight)
    resizeObserver.observe(surface)

    return () => resizeObserver.disconnect()
  }, [])

  const clearPerformanceToolbarTimeout = useCallback(() => {
    if (performanceToolbarTimeoutRef.current !== null) {
      window.clearTimeout(performanceToolbarTimeoutRef.current)
      performanceToolbarTimeoutRef.current = null
    }
  }, [])

  const schedulePerformanceToolbarHide = useCallback(() => {
    clearPerformanceToolbarTimeout()
    performanceToolbarTimeoutRef.current = window.setTimeout(() => {
      setPerformanceToolbarVisible(false)
    }, PERFORMANCE_TOOLBAR_HIDE_DELAY_MS)
  }, [clearPerformanceToolbarTimeout])

  const activeDocument = useMemo(
    () => documents.find((doc) => doc.id === activeDocumentId) ?? null,
    [documents, activeDocumentId],
  )

  const history = activeDocument && histories[activeDocument.id]
  const width = annotationTool === 'eraser' ? eraserWidth : annotationTool === 'pen' ? penWidth : highlighterWidth
  const setWidth = annotationTool === 'eraser' ? setEraserWidth : annotationTool === 'pen' ? setPenWidth : setHighlighterWidth

  const moveHistory = (delta: number) => {
    if (!activeDocument || !history || activeStrokeRef.current) return
    setHistories({ ...histories, [activeDocument.id]: { ...history, cursor: history.cursor + delta } })
  }

  const totalPages = activeDocument?.pages ?? 0
  const pageStep = twoPageMode ? 2 : 1

  const goToPreviousPage = useCallback(() => {
    setPageNumber((current) => Math.max(1, current - pageStep))
  }, [pageStep])

  const goToNextPage = useCallback(() => {
    setPageNumber((current) => {
      if (!totalPages) {
        return current + pageStep
      }
      return Math.min(totalPages, current + pageStep)
    })
  }, [pageStep, totalPages])

  useEffect(() => {
    if (!twoPageMode) {
      return
    }

    setPageNumber((current) => current % 2 === 0 ? current - 1 : current)
  }, [twoPageMode])

  const pageStatusText = useMemo(() => {
    if (!activeDocument) {
      return 'Import a PDF to begin'
    }

    if (!twoPageMode || !totalPages) {
      return `Page ${pageNumber}${totalPages ? ` of ${totalPages}` : ''}`
    }

    const rightPage = Math.min(pageNumber + 1, totalPages)
    if (rightPage === pageNumber) {
      return `Page ${pageNumber} of ${totalPages}`
    }
    return `Pages ${pageNumber}-${rightPage} of ${totalPages}`
  }, [activeDocument, pageNumber, totalPages, twoPageMode])

  const singlePageHeight = useMemo(
    () => Math.max(320, Math.floor(surfaceSize.height - 16)),
    [surfaceSize.height],
  )

  const doublePageWidth = useMemo(
    () => Math.max(220, Math.floor((surfaceSize.width - 48) / 2)),
    [surfaceSize.width],
  )

  useEffect(() => {
    if (!performanceMode) {
      clearPerformanceToolbarTimeout()
      setPerformanceToolbarVisible(true)
      return
    }

    setPerformanceToolbarVisible(true)
    schedulePerformanceToolbarHide()

    return clearPerformanceToolbarTimeout
  }, [clearPerformanceToolbarTimeout, performanceMode, schedulePerformanceToolbarHide])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement ||
          event.target instanceof HTMLInputElement ||
          (event.target instanceof HTMLButtonElement && [' ', 'Enter'].includes(event.key))) return
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault()
        goToPreviousPage()
        return
      }

      if (
        event.key === 'ArrowRight' ||
        event.key === 'PageDown' ||
        event.key === ' ' ||
        event.key === 'Enter'
      ) {
        event.preventDefault()
        goToNextPage()
        return
      }

      if (event.key === 'Escape' && performanceMode) {
        event.preventDefault()
        setPerformanceMode(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goToNextPage, goToPreviousPage, performanceMode])

  const importFiles = useCallback((incomingFiles: FileList | File[]) => {
    const selected = Array.from(incomingFiles)
      .filter((file) => file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf'))
      .map((file) => ({
        id: `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        file,
        pages: null,
      }))

    if (!selected.length) {
      return
    }

    setDocuments((current) => {
      const next = [...current, ...selected]
      if (!activeDocumentId && next.length > 0) {
        setActiveDocumentId(next[0].id)
        setPageNumber(1)
      }
      return next
    })
  }, [activeDocumentId])

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextFiles = event.target.files
    if (!nextFiles || nextFiles.length === 0) {
      return
    }
    importFiles(nextFiles)
    event.target.value = ''
  }

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (event.dataTransfer.files.length === 0) {
      return
    }
    importFiles(event.dataTransfer.files)
  }

  const removeDocument = (id: string) => {
    setDocuments((current) => {
      const next = current.filter((doc) => doc.id !== id)
      if (id === activeDocumentId) {
        const fallback = next[0] ?? null
        setActiveDocumentId(fallback ? fallback.id : null)
        setPageNumber(1)
      }
      return next
    })

    setHistories((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  const handlePerformanceRevealClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (editing || !performanceMode || performanceToolbarVisible) {
      return
    }

    if (event.clientY > window.innerHeight * 0.25) {
      return
    }

    setPerformanceToolbarVisible(true)
    schedulePerformanceToolbarHide()
  }

  const hidePerformanceToolbarNow = () => {
    clearPerformanceToolbarTimeout()
    setPerformanceToolbarVisible(false)
  }

  const getAnnotationKey = useCallback((documentId: string, page: number) => `${documentId}:${page}`, [])

  const addAnnotation = (key: string, stroke: Annotation) => {
    setHistories((current) => {
      const prior = current[key]
      const strokes = prior ? prior.strokes.slice(0, prior.cursor) : []
      strokes.push(stroke)
      return { ...current, [key]: { strokes, cursor: strokes.length } }
    })
  }

  const startStroke = (event: React.PointerEvent<HTMLDivElement>, page: number) => {
    if (!activeDocument || !editing || activeStrokeRef.current || event.button !== 0) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return
    }

    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const key = activeDocument.id
    if (annotationTool === 'text') {
      if (textPosition) {
        readerSurfaceRef.current?.querySelector('textarea')?.blur()
        return
      }
      setTextPosition({
        documentId: key, page, pageWidth: rect.width, pageHeight: rect.height,
        x: Math.min(x, Math.max(0, 1 - 96 / rect.width)),
        y: Math.min(y, Math.max(0, 1 - fontSize * 1.25 / rect.height)),
      })
      return
    }
    const stroke: AnnotationStroke = {
      page,
      tool: annotationTool,
      color: annotationTool === 'eraser' ? 'black' : annotationTool === 'pen' ? penColor : highlighterColor,
      width: width / rect.width,
      points: [{ x, y }, { x, y }],
    }

    activeStrokeRef.current = { key, pointerId: event.pointerId, stroke }
    event.currentTarget.setPointerCapture(event.pointerId)
    addAnnotation(key, stroke)
  }

  const continueStroke = (event: React.PointerEvent<HTMLDivElement>) => {
    const activeStroke = activeStrokeRef.current
    if (activeStroke?.pointerId !== event.pointerId) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return
    }

    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const previous = activeStroke.stroke.points[activeStroke.stroke.points.length - 1]
    if (previous && Math.abs(previous.x - x) < 0.001 && Math.abs(previous.y - y) < 0.001) {
      return
    }

    const { key, stroke } = activeStroke
    const updated = { ...stroke, points: [...stroke.points, { x, y }] }
    activeStroke.stroke = updated
    setHistories((current) => {
      const prior = current[key]
      if (!prior) return current
      const strokes = [...prior.strokes]
      strokes[prior.cursor - 1] = updated
      return { ...current, [key]: { ...prior, strokes } }
    })
  }

  const endStroke = (event: React.PointerEvent<HTMLDivElement>) => {
    if (activeStrokeRef.current?.pointerId !== event.pointerId) {
      return
    }
    event.stopPropagation()
    activeStrokeRef.current = null
  }

  const renderAnnotatedPage = (page: number, pageProps: { width?: number; height?: number }) => {
    if (!activeDocument) {
      return null
    }

    const key = getAnnotationKey(activeDocument.id, page)
    const strokes = history?.strokes.slice(0, history.cursor).filter((stroke) => stroke.page === page) ?? []

    return (
      <div className="annotated-page" key={key}>
        <Page
          pageNumber={page}
          width={pageProps.width}
          height={pageProps.height}
          renderTextLayer={false}
          renderAnnotationLayer={false}
        />
        <div
          className={`annotation-layer ${annotationTool === 'none' ? '' : annotationTool === 'text' ? 'typing' : 'drawing'}`}
          onPointerDown={(event) => startStroke(event, page)}
          onPointerMove={continueStroke}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onLostPointerCapture={endStroke}
        >
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
            {renderInk(key, strokes)}
          </svg>
          {textPosition?.documentId === activeDocument.id && textPosition.page === page && (
            <textarea
              autoFocus
              aria-label="Annotation text"
              className="annotation-text text-entry"
              rows={1}
              style={{
                left: `${textPosition.x * 100}%`, top: `${textPosition.y * 100}%`,
                width: `${(1 - textPosition.x) * 100}%`,
                fontFamily: font, fontSize, color: textColor,
                backgroundColor: textColor === '#f8fafc' ? '#1e293b' : '#ffffffdf',
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onInput={({ currentTarget }) => {
                currentTarget.style.height = 'auto'
                currentTarget.style.height = `${currentTarget.scrollHeight}px`
              }}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') event.currentTarget.value = ''
                else if (event.key !== 'Enter' || event.shiftKey) return
                event.preventDefault()
                event.currentTarget.blur()
              }}
              onBlur={({ currentTarget }) => {
                const value = currentTarget.value
                if (value.trim()) {
                  addAnnotation(activeDocument.id, {
                    ...textPosition, tool: 'text', value, font, size: fontSize, color: textColor,
                  })
                }
                setTextPosition(null)
              }}
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      className={`reader-root ${performanceMode ? 'mode-performance' : ''} ${performanceMode && !editing && !performanceToolbarVisible ? 'toolbar-hidden' : ''}`}
      onClick={handlePerformanceRevealClick}
    >
      {!performanceMode && (
        <aside className="library-pane">
          <header className="library-header">
            <h1>HardCase Reader</h1>
            <button
              type="button"
              className="primary-button"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={16} />
              <span>Import PDF</span>
            </button>
            <input
              ref={fileInputRef}
              className="hidden-input"
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={handleFileInputChange}
            />
          </header>

          <div
            className="dropzone"
            onDragOver={(event) => event.preventDefault()}
            onDrop={onDrop}
          >
            <FileUp size={20} />
            <p>Drag and drop PDFs here</p>
          </div>

          <section className="document-list">
            <h2>
              <ListMusic size={15} />
              <span>Charts</span>
            </h2>

            {documents.length === 0 ? (
              <p className="empty-list">No charts imported yet.</p>
            ) : (
              <ul>
                {documents.map((doc) => (
                  <li key={doc.id} className={doc.id === activeDocumentId ? 'active' : ''}>
                    <button
                      type="button"
                      className="doc-select"
                      onClick={() => {
                        setActiveDocumentId(doc.id)
                        setPageNumber(1)
                      }}
                    >
                      {doc.name}
                    </button>
                    <button
                      type="button"
                      className="doc-delete"
                      onClick={() => removeDocument(doc.id)}
                      aria-label={`Remove ${doc.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      )}

      <main className="reader-pane">
        {!editing ? (
          <header className="reader-toolbar">
            <div className="toolbar-title">
              <h2>{activeDocument ? activeDocument.name : 'No Document Selected'}</h2>
              <p>{pageStatusText}</p>
            </div>

            <div className="toolbar-controls">
              <button
                type="button"
                className="icon-button"
                onClick={goToPreviousPage}
                disabled={pageNumber <= 1 || !activeDocument}
                aria-label="Previous page"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={goToNextPage}
                disabled={!activeDocument || (Boolean(totalPages) && pageNumber >= totalPages)}
                aria-label="Next page"
              >
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                className={`icon-button ${twoPageMode ? 'active' : ''}`}
                onClick={() => setTwoPageMode((current) => !current)}
                disabled={!activeDocument}
                aria-label={twoPageMode ? 'Switch to single-page view' : 'Switch to two-page view'}
                title={twoPageMode ? 'Single-page view' : 'Two-page view'}
              >
                <BookOpen size={16} />
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setPerformanceMode((current) => !current)}
                disabled={!activeDocument}
              >
                {performanceMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                <span>{performanceMode ? 'Exit Perform' : 'Perform'}</span>
              </button>
              {performanceMode && performanceToolbarVisible && (
                <button
                  type="button"
                  className="icon-button"
                  onClick={hidePerformanceToolbarNow}
                  aria-label="Hide toolbar"
                  title="Hide toolbar"
                >
                  <EyeOff size={16} />
                </button>
              )}
              <button className="icon-button" disabled={!activeDocument} title="Annotate" aria-label="Annotate"
                onClick={() => { clearPerformanceToolbarTimeout(); setAnnotationTool('pen') }}>
                <PenLine size={18} />
              </button>
            </div>
          </header>
        ) : (
          <header className="reader-toolbar annotation-controls" aria-label="Annotations">
            <div className="toolbar-controls">
              <button className="icon-button" title="Undo" aria-label="Undo"
                disabled={!history?.cursor} onClick={() => moveHistory(-1)}>
                <Undo2 size={18} />
              </button>
              <button className="icon-button" title="Redo" aria-label="Redo"
                disabled={!history || history.cursor === history.strokes.length} onClick={() => moveHistory(1)}>
                <Redo2 size={18} />
              </button>
              <button
                type="button"
                className={`icon-button ${annotationTool === 'pen' ? 'active' : ''}`}
                onClick={() => setAnnotationTool('pen')}
                disabled={!activeDocument}
                aria-label="Pen tool"
                title="Pen tool"
              >
                <PenLine size={16} />
              </button>
              <button
                type="button"
                className={`icon-button ${annotationTool === 'highlighter' ? 'active' : ''}`}
                onClick={() => setAnnotationTool('highlighter')}
                disabled={!activeDocument}
                aria-label="Highlighter tool"
                title="Highlighter tool"
              >
                <Highlighter size={16} />
              </button>
              <button className={`icon-button ${annotationTool === 'eraser' ? 'active' : ''}`}
                title="Eraser" aria-label="Eraser" onClick={() => setAnnotationTool('eraser')}>
                <Eraser size={18} />
              </button>
              <button className={`icon-button ${annotationTool === 'text' ? 'active' : ''}`}
                title="Text" aria-label="Text" aria-pressed={annotationTool === 'text'}
                onClick={() => setAnnotationTool('text')}>
                <Type size={18} />
              </button>
              {annotationTool === 'text' && (
                <>
                  <select aria-label="Font" value={font} onChange={(event) => setFont(event.target.value)}>
                    <option value="sans-serif">Sans serif</option>
                    <option value="serif">Serif</option>
                    <option value="monospace">Monospace</option>
                  </select>
                  <select aria-label="Font size" value={fontSize} onChange={(event) => setFontSize(Number(event.target.value))}>
                    {[12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64].map((size) => (
                      <option key={size} value={size}>{size} px</option>
                    ))}
                  </select>
                </>
              )}
              {annotationTool !== 'eraser' && <div className="annotation-palette">
                {(annotationTool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS).map((color) => {
                  const selectedColor = annotationTool === 'text' ? textColor : annotationTool === 'highlighter' ? highlighterColor : penColor
                  return (
                    <button
                      key={color}
                      type="button"
                      className={`color-swatch ${selectedColor === color ? 'active' : ''}`}
                      style={{ backgroundColor: color }}
                      onClick={() => {
                        if (annotationTool === 'highlighter') {
                          setHighlighterColor(color)
                        } else if (annotationTool === 'text') {
                          setTextColor(color)
                        } else {
                          setPenColor(color)
                        }
                      }}
                      disabled={!activeDocument}
                      aria-label={`Select ${annotationTool} color ${color === '#000000' ? 'black' : color}`}
                    />
                  )
                })}
              </div>}
              {annotationTool !== 'text' && <label className="width-control">
                Width
                <input type="range" min={annotationTool === 'pen' ? 1 : 8}
                  max={annotationTool === 'eraser' ? 60 : annotationTool === 'pen' ? 10 : 30}
                  value={width} onChange={(event) => setWidth(Number(event.target.value))} />
              </label>}
              <button className="icon-button" title="Close annotations" aria-label="Close annotations"
                onClick={(event) => {
                  event.stopPropagation()
                  setAnnotationTool('none')
                  if (performanceMode) hidePerformanceToolbarNow()
                }}>
                <X size={18} />
              </button>
            </div>
          </header>
        )}

        <section ref={readerSurfaceRef} className="reader-surface">
          {!activeDocument ? (
            <div className="blank-state">
              <FileUp size={32} />
              <p>Import a PDF chart to start reading.</p>
            </div>
          ) : (
            <div className="pdf-shell">
              <Document
                file={activeDocument.file}
                loading={<div className="loading">Loading PDF...</div>}
                onLoadSuccess={(result) => {
                  setDocuments((current) =>
                    current.map((doc) => doc.id === activeDocument.id ? { ...doc, pages: result.numPages } : doc),
                  )
                  setPageNumber((currentPage) => Math.max(1, Math.min(result.numPages, currentPage)))
                }}
              >
                {twoPageMode ? (
                  <div className="page-spread">
                    {renderAnnotatedPage(pageNumber, { width: doublePageWidth })}
                    {(!totalPages || pageNumber + 1 <= totalPages) && (
                      renderAnnotatedPage(pageNumber + 1, { width: doublePageWidth })
                    )}
                  </div>
                ) : (
                  renderAnnotatedPage(pageNumber, { height: singlePageHeight })
                )}
              </Document>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

export default App
