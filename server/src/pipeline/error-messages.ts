export function formatPipelineError(stage: string, command: string, stderr: string): string {
  const details = extractRelevantError(stderr);

  const messages: Record<string, string> = {
    frame_extraction:
      'Failed to process video. Make sure the file is a valid MP4, MOV, or WebM video.',
    camera_estimation: `Camera estimation failed. ${details || 'The scan may not have enough visual overlap or distinctive features. Try recording a slower, longer scan with multiple angles of each surface.'}`,
    splat_training:
      'Failed to train the 3D model. The camera poses may not be accurate enough. Try recording with better lighting and more overlap between frames.',
    post_processing:
      'Failed to finalize the 3D model. This may be a temporary issue—try uploading again.',
  };

  return messages[stage] || `Processing failed at ${stage.replace('_', ' ')}.`;
}

function extractRelevantError(stderr: string): string {
  const lines = stderr.split('\n');

  // Look for specific COLMAP error patterns
  if (stderr.includes('No good initial image pair found')) {
    return 'Not enough matching features between frames.';
  }
  if (stderr.includes('bad initial pair')) {
    return 'Could not match enough frames together.';
  }
  if (stderr.includes('Failed to create any sparse model')) {
    return 'Unable to reconstruct the camera positions from this video.';
  }

  // Return last meaningful line if it exists
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line && !line.startsWith('[') && !line.includes('Elapsed time')) {
      return line.substring(0, 120);
    }
  }

  return '';
}
