import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FileUp,
  Highlighter,
  ListMusic,
  Maximize2,
  Minimize2,
  PenLine,
  Trash2,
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

type AnnotationTool = 'none' | 'pen' | 'highlighter'

type AnnotationPoint = {
  x: number
  y: number
}

type AnnotationStroke = {
  tool: Exclude<AnnotationTool, 'none'>
  color: string
  width: number
  points: AnnotationPoint[]
}

const PERFORMANCE_TOOLBAR_HIDE_DELAY_MS = 3000
const PEN_COLORS = ['#f8fafc', '#ef4444', '#22c55e', '#3b82f6', '#eab308']
const HIGHLIGHTER_COLORS = ['#fde047', '#f97316', '#a3e635', '#38bdf8', '#f472b6']

function App() {
  const [documents, setDocuments] = useState<ReaderDocument[]>([])
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [twoPageMode, setTwoPageMode] = useState(false)
  const [performanceMode, setPerformanceMode] = useState(false)
  const [performanceToolbarVisible, setPerformanceToolbarVisible] = useState(true)
  const [annotationTool, setAnnotationTool] = useState<AnnotationTool>('none')
  const [penColor, setPenColor] = useState(PEN_COLORS[0])
  const [highlighterColor, setHighlighterColor] = useState(HIGHLIGHTER_COLORS[0])
  const [penWidth, setPenWidth] = useState(3)
  const [highlighterWidth, setHighlighterWidth] = useState(14)
  const [annotationsByPage, setAnnotationsByPage] = useState<Record<string, AnnotationStroke[]>>({})
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 })
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const readerSurfaceRef = useRef<HTMLElement | null>(null)
  const performanceToolbarTimeoutRef = useRef<number | null>(null)
  const activeStrokeRef = useRef<{ key: string; stroke: AnnotationStroke } | null>(null)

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

    setAnnotationsByPage((current) => {
      const next: Record<string, AnnotationStroke[]> = {}
      Object.entries(current).forEach(([key, value]) => {
        if (!key.startsWith(`${id}:`)) {
          next[key] = value
        }
      })
      return next
    })
  }

  const handlePerformanceRevealClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!performanceMode || performanceToolbarVisible) {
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

  const startStroke = (event: React.PointerEvent<HTMLDivElement>, page: number) => {
    if (!activeDocument || annotationTool === 'none') {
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
    const key = getAnnotationKey(activeDocument.id, page)
    const stroke: AnnotationStroke = {
      tool: annotationTool,
      color: annotationTool === 'pen' ? penColor : highlighterColor,
      width: (annotationTool === 'pen' ? penWidth : highlighterWidth) / rect.width,
      points: [{ x, y }],
    }

    activeStrokeRef.current = { key, stroke }
    event.currentTarget.setPointerCapture(event.pointerId)

    setAnnotationsByPage((current) => ({
      ...current,
      [key]: [...(current[key] ?? []), stroke],
    }))
  }

  const continueStroke = (event: React.PointerEvent<HTMLDivElement>) => {
    const activeStroke = activeStrokeRef.current
    if (!activeStroke) {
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

    activeStroke.stroke.points.push({ x, y })

    setAnnotationsByPage((current) => {
      const pageStrokes = current[activeStroke.key]
      if (!pageStrokes || pageStrokes.length === 0) {
        return current
      }

      const nextStrokes = [...pageStrokes]
      nextStrokes[nextStrokes.length - 1] = {
        ...activeStroke.stroke,
        points: [...activeStroke.stroke.points],
      }
      return {
        ...current,
        [activeStroke.key]: nextStrokes,
      }
    })
  }

  const endStroke = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!activeStrokeRef.current) {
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
    const strokes = annotationsByPage[key] ?? []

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
          className={`annotation-layer ${annotationTool === 'none' ? '' : 'drawing'}`}
          onPointerDown={(event) => startStroke(event, page)}
          onPointerMove={continueStroke}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
        >
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
            {strokes.map((stroke, index) => (
              <polyline
                key={`${key}-${index}`}
                points={stroke.points.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="none"
                stroke={stroke.color}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={stroke.tool === 'highlighter' ? 0.4 : 1}
                strokeWidth={stroke.width}
              />
            ))}
          </svg>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`reader-root ${performanceMode ? 'mode-performance' : ''} ${performanceMode && !performanceToolbarVisible ? 'toolbar-hidden' : ''}`}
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
            <div className="annotation-controls">
              <button
                type="button"
                className={`icon-button ${annotationTool === 'pen' ? 'active' : ''}`}
                onClick={() => setAnnotationTool((current) => current === 'pen' ? 'none' : 'pen')}
                disabled={!activeDocument}
                aria-label="Pen tool"
                title="Pen tool"
              >
                <PenLine size={16} />
              </button>
              <button
                type="button"
                className={`icon-button ${annotationTool === 'highlighter' ? 'active' : ''}`}
                onClick={() => setAnnotationTool((current) => current === 'highlighter' ? 'none' : 'highlighter')}
                disabled={!activeDocument}
                aria-label="Highlighter tool"
                title="Highlighter tool"
              >
                <Highlighter size={16} />
              </button>
              <div className="annotation-palette">
                {(annotationTool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS).map((color) => {
                  const selectedColor = annotationTool === 'highlighter' ? highlighterColor : penColor
                  return (
                    <button
                      key={color}
                      type="button"
                      className={`color-swatch ${selectedColor === color ? 'active' : ''}`}
                      style={{ backgroundColor: color }}
                      onClick={() => {
                        if (annotationTool === 'highlighter') {
                          setHighlighterColor(color)
                        } else {
                          setPenColor(color)
                        }
                      }}
                      disabled={!activeDocument}
                      aria-label={`Select ${annotationTool === 'highlighter' ? 'highlighter' : 'pen'} color`}
                    />
                  )
                })}
              </div>
              <label className="width-control">
                <span>{annotationTool === 'highlighter' ? 'H' : 'P'}</span>
                <input
                  type="range"
                  min={annotationTool === 'highlighter' ? 8 : 1}
                  max={annotationTool === 'highlighter' ? 30 : 10}
                  step={1}
                  value={annotationTool === 'highlighter' ? highlighterWidth : penWidth}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (annotationTool === 'highlighter') {
                      setHighlighterWidth(value)
                    } else {
                      setPenWidth(value)
                    }
                  }}
                  disabled={!activeDocument}
                  aria-label={annotationTool === 'highlighter' ? 'Highlighter width' : 'Pen width'}
                />
              </label>
            </div>
          </div>
        </header>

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
