import NProgress from 'nprogress'
import 'nprogress/nprogress.css'

NProgress.configure({
  showSpinner: false,
  trickleSpeed: 200,
  minimum: 0.08,
})

export function startProgress() {
  NProgress.start()
}

export function doneProgress() {
  NProgress.done()
}
