-- Foto profilo: il limite del bucket «avatars» passa da 2 MB a 10 MB (l'app ricomprime comunque a 800 px prima di caricare).
update storage.buckets set file_size_limit = 10485760 where id = 'avatars';
