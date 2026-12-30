// Fork only: keeps an open page current. Downloads finish in the background, nobody should have to reload.
"use client"

import { useEffect, useRef } from "react"

const EVERY = 60_000
const AT_MOST_EVERY = 5_000  // returning to the tab fires focus and visibilitychange together

/** Runs `refresh` on returning to the tab and once a minute while it is visible. It should fail silently. */
export function useAutoRefresh(refresh: () => void) {
    const latest = useRef(refresh)
    useEffect(() => { latest.current = refresh })
    useEffect(() => {
        let last = Date.now()
        const run = () => {
            if (document.visibilityState !== "visible" || Date.now() - last < AT_MOST_EVERY) return
            last = Date.now()
            latest.current()
        }
        const timer = setInterval(run, EVERY)
        window.addEventListener("focus", run)
        document.addEventListener("visibilitychange", run)
        return () => { clearInterval(timer); window.removeEventListener("focus", run); document.removeEventListener("visibilitychange", run) }
    }, [])
}
