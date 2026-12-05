import './dw-persona.css'
import { DEVIN_MARK_PATH } from './DwMark'

export default function ThinkingPersona() {
  return (
    <span className="dw-persona relative flex size-[17px] flex-shrink-0" aria-hidden="true">
      <svg viewBox="0 0 48 48" className="size-full" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g className="dw-persona__core">
          <g className="dw-persona__orbit">
            <path d={DEVIN_MARK_PATH} fill="currentColor" />
          </g>
        </g>
      </svg>
    </span>
  )
}
