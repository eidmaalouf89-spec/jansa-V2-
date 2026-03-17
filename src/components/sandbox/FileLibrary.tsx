// src/components/sandbox/FileLibrary.tsx
// Left panel — drag & drop file upload zone + file list with annotations.

import { useState, useCallback, useRef } from 'react';
import { useSandboxContext } from '../../context/SandboxContext';

export function FileLibrary() {
  const { files, addFile, removeFile, updateFileAnnotation } = useSandboxContext();
  const [isDragging, setIsDragging] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback(() => setIsDragging(false), []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const droppedFiles = Array.from(e.dataTransfer.files);
    droppedFiles.forEach(f => addFile(f));
  }, [addFile]);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    selectedFiles.forEach(f => addFile(f));
    if (inputRef.current) inputRef.current.value = '';
  }, [addFile]);

  const startAnnotation = (fileId: string, current?: string) => {
    setEditingId(fileId);
    setNoteText(current || '');
  };

  const saveAnnotation = () => {
    if (editingId) {
      updateFileAnnotation(editingId, noteText);
      setEditingId(null);
      setNoteText('');
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'reading': return '⏳';
      case 'done': return '✓';
      case 'error': return '✗';
      default: return '...';
    }
  };

  const getFileIcon = (type: string, name: string) => {
    if (type === 'application/pdf' || name.endsWith('.pdf')) return '📄';
    if (type.startsWith('image/')) return '🖼️';
    if (name.endsWith('.csv') || name.endsWith('.xlsx') || name.endsWith('.xls')) return '📊';
    return '📝';
  };

  return (
    <div className="sandbox-panel sandbox-files">
      <div className="sandbox-panel__header">
        <h3 className="sandbox-panel__title">File Library</h3>
        <span className="sandbox-panel__count">{files.length} file{files.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Drop zone */}
      <div
        className={`sandbox-dropzone ${isDragging ? 'sandbox-dropzone--active' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.xlsx,.xls,.xml"
          style={{ display: 'none' }}
          onChange={handleFileSelect}
        />
        <div className="sandbox-dropzone__icon">
          {isDragging ? '📂' : '📁'}
        </div>
        <div className="sandbox-dropzone__text">
          {isDragging ? 'Drop files here' : 'Drag & drop files or click to browse'}
        </div>
        <div className="sandbox-dropzone__hint">
          PDF, Images, Text, Excel/CSV
        </div>
      </div>

      {/* File list */}
      <div className="sandbox-filelist">
        {files.map(f => (
          <div key={f.id} className={`sandbox-file sandbox-file--${f.status}`}>
            <div className="sandbox-file__row">
              <span className="sandbox-file__icon">{getFileIcon(f.type, f.name)}</span>
              <div className="sandbox-file__info">
                <div className="sandbox-file__name" title={f.name}>
                  {f.name}
                </div>
                <div className="sandbox-file__meta">
                  {formatSize(f.size)} · {getStatusIcon(f.status)} {f.status === 'reading' ? 'Reading...' : f.status === 'done' ? 'Ready' : 'Error'}
                </div>
              </div>
              <button
                className="sandbox-file__remove"
                onClick={() => removeFile(f.id)}
                title="Remove file"
              >
                ×
              </button>
            </div>

            {/* Annotation */}
            {editingId === f.id ? (
              <div className="sandbox-file__annotation-edit">
                <input
                  type="text"
                  value={noteText}
                  onChange={e => setNoteText(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && saveAnnotation()}
                  onBlur={saveAnnotation}
                  placeholder="Add a note about this file..."
                  autoFocus
                  className="sandbox-file__annotation-input"
                />
              </div>
            ) : (
              <div
                className="sandbox-file__annotation"
                onClick={() => startAnnotation(f.id, f.annotation)}
              >
                {f.annotation || '+ Add note'}
              </div>
            )}
          </div>
        ))}

        {files.length === 0 && (
          <div className="sandbox-filelist__empty">
            No files yet. Upload project documents to get started.
          </div>
        )}
      </div>
    </div>
  );
}
