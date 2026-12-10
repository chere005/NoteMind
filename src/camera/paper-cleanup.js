(() => {
  const MAX_PIXELS = 16 * 1024 * 1024
  let nextId = 0
  const validLevel = level => level === undefined || Number.isFinite(level) && level >= 0 && level <= 100

  function clean(bitmap, paperColour, { signal, timeout = 60000, backgroundCleanup, textLightness, highlightPickup, flattenPaper } = {}) {
    if (!bitmap || !Number.isSafeInteger(bitmap.width) || !Number.isSafeInteger(bitmap.height) || bitmap.width < 1 || bitmap.height < 1 || bitmap.width * bitmap.height > MAX_PIXELS) {
      bitmap?.close?.()
      return Promise.reject(Error("This picture is too large to clean up safely."))
    }
    if (!['white', 'cream', 'dark'].includes(paperColour)) {
      bitmap.close?.()
      return Promise.reject(Error("Choose one of the available paper colours."))
    }
    if (!validLevel(backgroundCleanup) || !validLevel(textLightness) || !validLevel(highlightPickup) || flattenPaper !== undefined && typeof flattenPaper !== 'boolean') {
      bitmap.close?.()
      return Promise.reject(Error("Invalid paper cleanup settings."))
    }
    if (signal?.aborted) {
      bitmap.close?.()
      return Promise.reject(Object.assign(Error("Paper cleanup cancelled."), { name: "AbortError" }))
    }
    const id = ++nextId, width = bitmap.width, height = bitmap.height
    return new Promise((resolve, reject) => {
      let worker, timer
      const finish = (error, value) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        worker?.terminate()
        if (error) reject(error); else resolve(value)
      }
      const abort = () => finish(Object.assign(Error("Paper cleanup cancelled."), { name: "AbortError" }))
      try {
        worker = new Worker(new URL('../generated/paper-clean-worker.js', document.baseURI), { type: 'module' })
        worker.onmessage = event => {
          const answer = event.data
          if (answer?.id !== id) return
          if (answer.error) return finish(Error(answer.error))
          if (!(answer.blob instanceof Blob) || answer.blob.type !== 'image/png' || !answer.blob.size || answer.width !== width || answer.height !== height || !Number.isSafeInteger(answer.writingPixels) || answer.writingPixels < 1) return finish(Error("Paper cleanup returned an invalid picture."))
          finish(null, answer)
        }
        worker.onerror = event => { event.preventDefault?.(); finish(Error(event.message || "Paper cleanup stopped.")) }
        worker.onmessageerror = () => finish(Error("Paper cleanup returned unreadable data."))
        signal?.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => finish(Error("Paper cleanup took too long.")), timeout)
        worker.postMessage({ id, bitmap, paperColour, backgroundCleanup, textLightness, highlightPickup, flattenPaper }, [bitmap])
      } catch (error) {
        bitmap.close?.()
        finish(error)
      }
    })
  }

  window.NoteMindPaperCleanup = Object.freeze({ clean })
})()
