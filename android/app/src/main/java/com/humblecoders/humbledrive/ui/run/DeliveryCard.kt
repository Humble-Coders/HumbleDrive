package com.humblecoders.humbledrive.ui.run

import android.content.ActivityNotFoundException
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.humblecoders.humbledrive.R
import com.humblecoders.humbledrive.domain.RunError
import com.humblecoders.humbledrive.ui.code.messageRes
import com.humblecoders.humbledrive.ui.theme.*
import java.io.ByteArrayOutputStream

/**
 * Start the run, then close it with a photo at the destination.
 *
 * Renders [DeliveryStep] from the ViewModel. The only work done here is turning
 * the camera's Bitmap into downscaled JPEG bytes, which needs Android graphics
 * and so cannot live in the ViewModel.
 */
@Composable
fun DeliveryCard(
    status: String,
    delivery: DeliveryStep,
    actionError: RunError?,
    onStart: () -> Unit,
    onPhotoCaptured: (ByteArray?) -> Unit,
    onUpload: () -> Unit,
    onRetake: () -> Unit,
) {
    var cameraMissing by remember { mutableStateOf(false) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicturePreview()) { bmp ->
        onPhotoCaptured(bmp?.let { encodeJpeg(it) })
    }
    val takePhoto = {
        cameraMissing = false
        try {
            camera.launch(null)
        } catch (_: ActivityNotFoundException) {
            cameraMissing = true
        }
    }

    Surface(color = Card, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            when {
                delivery is DeliveryStep.Delivered || status == "completed" -> {
                    Text(
                        stringResource(R.string.delivery_done),
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = Gold,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        stringResource(R.string.delivery_done_body),
                        style = MaterialTheme.typography.bodyMedium,
                        color = TextMuted,
                    )
                }

                delivery is DeliveryStep.Preview || delivery is DeliveryStep.Uploading -> {
                    val jpeg = (delivery as? DeliveryStep.Preview)?.jpeg
                        ?: (delivery as DeliveryStep.Uploading).jpeg
                    val uploading = delivery is DeliveryStep.Uploading
                    val image = remember(jpeg) {
                        BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)?.asImageBitmap()
                    }
                    Text(
                        stringResource(R.string.delivery_preview_title),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Spacer(Modifier.height(8.dp))
                    if (image != null) {
                        Image(
                            bitmap = image,
                            contentDescription = stringResource(R.string.delivery_preview_title),
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp),
                        )
                        Spacer(Modifier.height(12.dp))
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = onRetake,
                            enabled = !uploading,
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                        ) { Text(stringResource(R.string.delivery_retake)) }
                        Button(
                            onClick = onUpload,
                            enabled = !uploading,
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                        ) {
                            if (uploading) {
                                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            } else {
                                Text(stringResource(R.string.delivery_upload))
                            }
                        }
                    }
                }

                status == "pending" -> {
                    val starting = delivery is DeliveryStep.Starting
                    Button(
                        onClick = onStart,
                        enabled = !starting,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                    ) {
                        if (starting) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        } else {
                            Text(stringResource(R.string.delivery_start))
                        }
                    }
                }

                else -> { // active
                    Text(
                        stringResource(R.string.delivery_active),
                        style = MaterialTheme.typography.bodyMedium,
                        color = TextMuted,
                    )
                    Spacer(Modifier.height(8.dp))
                    Button(
                        onClick = takePhoto,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                    ) { Text(stringResource(R.string.delivery_take_photo)) }
                }
            }

            val errorText = when {
                cameraMissing -> stringResource(R.string.delivery_no_camera)
                actionError == RunError.UNKNOWN && delivery is DeliveryStep.Preview ->
                    stringResource(R.string.delivery_upload_failed)
                actionError != null -> stringResource(actionError.messageRes())
                else -> null
            }
            if (errorText != null) {
                Spacer(Modifier.height(10.dp))
                Text(errorText, color = Gold, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

/** Downscale to max 1280 px on the long edge and JPEG at quality 75. */
private fun encodeJpeg(src: Bitmap): ByteArray {
    val maxEdge = 1280
    val longEdge = maxOf(src.width, src.height)
    val scaled = if (longEdge > maxEdge) {
        val f = maxEdge.toFloat() / longEdge
        Bitmap.createScaledBitmap(src, (src.width * f).toInt(), (src.height * f).toInt(), true)
    } else {
        src
    }
    return ByteArrayOutputStream().use { out ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 75, out)
        out.toByteArray()
    }
}
