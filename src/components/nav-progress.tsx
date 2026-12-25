// Fork only: a bar at the top from the click on a link until the new page is there — without it a slow page looked
// like a click that did nothing.
"use client"

import { useEffect, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"

export function NavProgress() {
    const here = `${usePathname()}?${useSearchParams()}`
    const [from, setFrom] = useState<string | null>(null)
    useEffect(() => {
        setFrom(null)  // arrived; Back to this page must not bring the bar back
        let timer: ReturnType<typeof setTimeout>
        const onClick = (e: MouseEvent) => {
            const a = (e.target as Element | null)?.closest?.("a")
            if (!a?.href || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute("download") || a.ariaDisabled === "true") return
            const to = new URL(a.href)
            if (to.origin !== location.origin || to.pathname.startsWith("/api/") || to.pathname + to.search === location.pathname + location.search) return
            setFrom(here)
            clearTimeout(timer)
            timer = setTimeout(() => setFrom(null), 15_000)
        }
        document.addEventListener("click", onClick, true)  // capture: next/link stops the browser's own navigation
        return () => { clearTimeout(timer); document.removeEventListener("click", onClick, true) }
    }, [here])
    return from === here ? <div role="progressbar" aria-label="Loading page" className="fixed inset-x-0 top-0 z-[200] h-1 bg-primary animate-pulse" /> : null
}
