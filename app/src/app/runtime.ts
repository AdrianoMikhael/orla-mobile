import { createBoot } from './boot'
import { session } from './session'
import { introPromise, revealApp } from './splash'

export const boot = createBoot({ prepare: session.restore, intro: introPromise(), reveal: revealApp })
