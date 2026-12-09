import tempfile
import unittest
from pathlib import Path
from notification_drawings import NotificationDrawings

class DrawingStoreTests(unittest.TestCase):
 def test_saved_global_drawings_survive_restart_and_cent_aliases(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'drawings.json';store=NotificationDrawings(path)
   level=dict(type='level',a=dict(time=1000,price=160),color='#ff0000',text='Support',account='secret')
   store.save(dict(drawings={'USDJPYc':[level]}));result=NotificationDrawings(path).snapshot('USDJPY')
   self.assertEqual(result[0]['text'],'Support');self.assertNotIn('account',result[0]);result.clear();self.assertEqual(len(store.snapshot('USDJPY')),1)
   store.save(dict(drawings={}));self.assertEqual(NotificationDrawings(path).snapshot('USDJPY'),[])
 def test_invalid_update_does_not_replace_saved_drawings(self):
  with tempfile.TemporaryDirectory() as folder:
   store=NotificationDrawings(Path(folder)/'drawings.json');good=dict(type='level',a=dict(time=1000,price=160));store.save(dict(drawings={'USDJPY':[good]}))
   for bad in (dict(type='evil',a=good['a']),dict(type='level',a=dict(time=1000,price=float('nan')))):
    with self.assertRaises(ValueError):store.save(dict(drawings={'USDJPY':[bad]}))
   self.assertEqual(store.snapshot('USDJPY'),[good])
