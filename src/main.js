import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import Gst from 'gi://Gst?version=1.0';
import 'gi://GstApp?version=1.0';
import 'gi://GstPbutils?version=1.0';

export async function main(argv) {
    Gst.init(null);
    const {Application} = await import('./application.js');
    return new Application().runAsync(argv);
}
