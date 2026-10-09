// ImageIO reads the original HEIC Apple MakerNote; no private GPS tags are printed.
import Foundation
import ImageIO

guard CommandLine.arguments.count == 2,
      let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as NSDictionary?,
      let apple = properties[kCGImagePropertyMakerAppleDictionary] as? NSDictionary,
      let identifier = apple["17"] as? String else {
    fputs("Apple Live Photo MakerNote 17 not found\n", stderr)
    exit(1)
}
print(identifier)
