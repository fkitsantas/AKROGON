// Alias target for an optional package that is not installed: importing it fails at once, so a feature that needs the package is refused rather than half working.
throw new Error('This optional package is not installed')
export {}
