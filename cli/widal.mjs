#!/usr/bin/env node
// The command under the name this tool had before it was called Aretuza.Code: widal. Its command
// is cli/aretuza.mjs now. This file only runs that program, so that a link or a setting from before
// the change of name keeps working for one release. A command a person types this way gets a note
// on stderr to type aretuza (see cli/aretuza.mjs). The status line and the hooks never print it.
import './aretuza.mjs'
